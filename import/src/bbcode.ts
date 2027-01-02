// BBCode import (JavaScript only), with the tag set of the 0.1 `bbcodeToCarve`. `bbcode-tree.ts` builds the tree of the
// items; for the inputs only parse5 reads as it does, this module writes the HTML and the 0.2 HTML importer reads it.
import { byteOffsetTable, commentEmptyItems, ImportInputError, type ImportDiagnostic, type ImportResult, withoutHtmlRanges } from './kit.ts'
import { importHtml } from './html.ts'
import { readAttribution } from './bbcode-quote.ts'
import {
  BLOCK, cellHasBlocks, codeLanguage, codeValue, imageAlt, INLINE, isTag, itemHasBlocks, MAX_LIST_START,
  PARAGRAPH_BREAK, paragraphItem, plainText, type Item, type Tag,
} from './bbcode-items.ts'
import { importBbcodeItems, needsHtmlRoute } from './bbcode-tree.ts'
import { append } from '../../src/append.ts'

/** The 0.1 limit: BBCode is bounded forum content, and a larger input is refused. */
export const BBCODE_MAX_INPUT_LENGTH = 262144

export class BbcodeInputTooLargeError extends ImportInputError {
  override readonly name = 'BbcodeInputTooLargeError'
  constructor(length: number) {
    super(`BBCode input exceeds maximum length of ${BBCODE_MAX_INPUT_LENGTH} bytes (got ${length})`, 'bbcode', 'input-too-long')
  }
}

const VOID = new Set(['hr', '*'])
const VERBATIM = new Set(['code', 'noparse', 'c', 'icode'])
const PLAIN = new Set(['color', 'size', 'font'])
const INLINE_HOST = new Set([...Object.keys(INLINE), ...PLAIN, 'url', 'email'])
const KNOWN = new Set([...BLOCK, ...VERBATIM, ...Object.keys(INLINE), ...PLAIN, 'url', 'email', 'img', 'youtube',
  'tr', 'td', 'th', '*'])
const TAG = /\[(\/?)([a-z*]+)(?:=([^\]]*)|[ \t]+([^\]]*))?\]/giu

const HTML_SPECIAL = /[&<>"]/u

function escapeHtml(value: string): string {
  if (!HTML_SPECIAL.test(value)) return value
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function unquote(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const quoted = value.length >= 2 && (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'"))
  return quoted ? value.slice(1, -1) : value
}

/** UTF-16 indices after newline folding mapped to byte offsets in the caller's input. */
function originalOffsets(input: string): Uint32Array {
  const offsets = byteOffsetTable(input)
  const normalized = input.replace(/\r\n?/gu, '\n')
  const result = new Uint32Array(normalized.length + 1)
  let original = 0
  for (let index = 0; index < normalized.length; index++) {
    result[index] = offsets[original] ?? 0
    original += input[original] === '\r' && input[original + 1] === '\n' ? 2 : 1
  }
  result[normalized.length] = offsets[input.length] ?? 0
  return result
}

/** Tags pair by name on a stack; unmatched delimiters stay literal text. */
class BbcodeReader {
  readonly root: Tag = { kind: 'tag', name: '', value: undefined, children: [], start: 0, end: 0 }
  private readonly stack: Tag[] = [this.root]
  private at = 0
  private readonly input: string
  private readonly diagnostics: ImportDiagnostic[]
  private readonly original: string
  private readonly unknown = new Map<string, number>()
  private firstOpenDiagnostics = 0
  private byteOffsets?: Uint32Array
  private asciiOffsets?: boolean

  constructor(input: string, original: string, diagnostics: ImportDiagnostic[]) {
    this.input = input
    this.original = original
    this.diagnostics = diagnostics
  }

  private get top(): Tag { return this.stack.at(-1) ?? this.root }

  private text(value: string): void {
    if (value === '') return
    const children = this.top.children
    const last = children.at(-1)
    if (typeof last === 'string') children[children.length - 1] = last + value
    else children.push(value)
  }

  read(): Item[] {
    const pattern = new RegExp(TAG.source, TAG.flags)
    // Every tag ends in `]`, and behind the last one each open bracket would read to the end of the input.
    const scanned = this.input.slice(0, this.input.lastIndexOf(']') + 1)
    for (let match = pattern.exec(scanned); match !== null; match = pattern.exec(scanned)) {
      this.tag(match)
      if (!this.toProtectedCloser(pattern, scanned)) break
    }
    this.text(this.input.slice(this.at))
    this.unwindUnclosed()
    this.reportFlattenedBlocks()
    return this.root.children
  }

  /** C2-T-077: nothing in a protected tag is a tag, so the scan goes on at its closer; false where it has none. */
  private toProtectedCloser(pattern: RegExp, scanned: string): boolean {
    const { name } = this.top
    if (!VERBATIM.has(name)) return true
    const closer = new RegExp(`\\[/${name}(?:=[^\\]]*|[ \\t]+[^\\]]*)?\\]`, 'giu')
    closer.lastIndex = this.at
    const found = closer.exec(scanned)
    if (found !== null) pattern.lastIndex = found.index
    return found !== null
  }

  private tag(match: RegExpExecArray): void {
    const [whole, slash, rawName] = match
    const name = (rawName ?? '').toLowerCase()
    this.text(this.input.slice(this.at, match.index))
    this.at = match.index + whole.length
    if (!slash && this.strayStructure(name)) {
      this.text(whole)
      return
    }
    if (!KNOWN.has(name)) {
      this.unknownTag(name, Boolean(slash), whole)
      return
    }
    if (slash) this.close(name, whole)
    else this.open(name, match, whole)
  }

  private strayStructure(name: string): boolean {
    return (name === 'tr' && this.top.name !== 'table') ||
      ((name === 'td' || name === 'th') && this.top.name !== 'tr')
  }

  private unknownTag(name: string, closing: boolean, whole: string): void {
    if (closing) {
      const depth = this.unknown.get(name) ?? 0
      if (depth === 0) this.text(whole)
      else this.unknown.set(name, depth - 1)
      return
    }
    this.unknown.set(name, (this.unknown.get(name) ?? 0) + 1)
    this.diagnostics.push({ code: 'import-element-mapped', severity: 'warning', channel: 'render-loss',
      foreignType: `bbcode:${name}`, message: `BBCode tag [${name}] has no counterpart; its content is kept` })
  }

  private openingRange(tag: Tag): { startOffset: number, endOffset: number } {
    this.asciiOffsets ??= this.original === this.input && /^[\x00-\x7f]*$/u.test(this.input)
    if (!this.asciiOffsets) this.byteOffsets ??= this.original === this.input
      ? byteOffsetTable(this.input) : originalOffsets(this.original)
    const end = this.input.indexOf(']', tag.start) + 1
    const startOffset = this.asciiOffsets ? tag.start : this.byteOffsets?.[tag.start] ?? 0
    const endOffset = this.asciiOffsets ? end : this.byteOffsets?.[end] ?? startOffset
    return { startOffset, endOffset }
  }

  private loss(tag: Tag, foreignType: string, message: string): void {
    this.diagnostics.push({ code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss',
      foreignType, message, range: this.openingRange(tag) })
  }

  private mappedBlock(tag: Tag): ImportDiagnostic {
    return { code: 'import-element-mapped', severity: 'warning', channel: 'render-loss',
      foreignType: `bbcode:${tag.name}`, message: `BBCode [${tag.name}] inside an inline tag is flattened; its text is kept`,
      range: this.openingRange(tag) }
  }

  /** Read the final tag tree: an unmatched closer can turn a former parent into literal text. */
  private reportFlattenedBlocks(): void {
    const pending: Array<{ item: Item, inline: boolean, flattened: boolean }> = []
    for (const item of this.root.children) pending.push({ item, inline: false, flattened: false })
    const mapped: ImportDiagnostic[] = []
    while (pending.length > 0) {
      const next = pending.pop()
      if (next === undefined) break
      const { item, inline, flattened } = next
      if (typeof item === 'string') continue
      const nowMapped = inline && BLOCK.has(item.name) && !flattened
      if (nowMapped) mapped.push(this.mappedBlock(item))
      const childInline = inline || INLINE_HOST.has(item.name)
      for (const child of item.children) pending.push({ item: child, inline: childInline, flattened: flattened || nowMapped })
    }
    if (mapped.length === 0) return
    const existing = this.diagnostics.splice(0)
    for (const entry of mapped.reverse()) this.diagnostics.push(entry)
    for (const entry of existing) this.diagnostics.push(entry)
  }

  private close(name: string, whole: string): void {
    const open = lastIndexOf(this.stack, name)
    if (open <= 0) { this.text(whole); return }
    while (this.stack.length - 1 > open) this.unwindOne()
    const closed = this.stack.pop()
    if (closed === undefined) return
    closed.end = this.at
    this.closedLosses(closed)
  }

  private closedLosses(closed: Tag): void {
    if (PLAIN.has(closed.name)) this.loss(closed, `bbcode:${closed.name}`, `Dropped BBCode ${closed.name} styling`)
    if (closed.name === 'spoiler' && closed.value !== undefined) {
      this.loss(closed, 'bbcode:spoiler', 'Dropped BBCode spoiler title')
    }
    if (closed.name === 'img' && closed.value !== undefined && imageAlt(closed.value) === undefined) {
      this.loss(closed, 'bbcode:img', 'Dropped BBCode image dimensions')
    }
    if (closed.name === 'list' && closed.value !== undefined && /^[0-9]+$/u.test(closed.value) &&
      Number(closed.value) > MAX_LIST_START) {
      this.loss(closed, 'bbcode:list', 'Dropped BBCode list start outside the supported range')
    }
    if (closed.name === 'quote' && closed.value !== undefined) this.quoteLosses(closed)
  }

  private quoteLosses(closed: Tag): void {
    for (const field of readAttribution(closed.value ?? '').dropped) {
      this.loss(closed, 'bbcode:quote', `Dropped unsupported quote field ${field.field}`)
    }
  }

  private open(name: string, match: RegExpExecArray, whole: string): void {
    if (name === '*') {
      if (this.top.name === '*') this.stack.pop()
      if (this.top.name !== 'list') { this.text(whole); return }
    }
    const tag = this.makeTag(name, match)
    this.top.children.push(tag)
    if (!VOID.has(name) || name === '*') this.pushTag(tag)
  }

  private makeTag(name: string, match: RegExpExecArray): Tag {
    const raw = match[3] ?? match[4]
    const value = name === 'quote' ? raw : unquote(raw)
    const tag: Tag = { kind: 'tag', name, value, children: [], start: match.index, end: this.at }
    return tag
  }

  private pushTag(tag: Tag): void {
    if (this.stack.length === 1) this.firstOpenDiagnostics = this.diagnostics.length
    this.stack.push(tag)
  }

  /** An unclosed tag is literal text again, and its content stays in place. */
  private unwindUnclosed(): void {
    if (this.stack.length <= 1) return
    const open = this.stack[1]
    if (open === undefined) return
    this.diagnostics.splice(this.firstOpenDiagnostics)
    this.root.children.splice(this.root.children.indexOf(open), 1, this.input.slice(open.start))
    this.stack.length = 1
  }

  private unwindOne(): void {
    const open = this.stack.pop()
    if (open === undefined) return
    if (open.name === '*') return
    const parent = this.top
    parent.children.splice(parent.children.indexOf(open), 1, literalOpen(this.input, open), ...open.children)
  }
}

function literalOpen(input: string, tag: Tag): string {
  const close = input.indexOf(']', tag.start)
  return input.slice(tag.start, close + 1)
}

function lastIndexOf(stack: Tag[], name: string): number {
  for (let index = stack.length - 1; index >= 0; index--) if (stack[index]?.name === name) return index
  return -1
}

function inlineHtml(items: Item[]): string {
  return items.map(item => typeof item === 'string' ? escapeHtml(item) : inlineTag(item)).join('')
}

function safeHref(value: string): string {
  return escapeHtml(value.trim())
}

function inlineTag(tag: Tag): string {
  const element = INLINE[tag.name]
  if (element !== undefined) return `<${element}>${inlineHtml(tag.children)}</${element}>`
  switch (tag.name) {
    case 'c':
    case 'icode': return `<code>${escapeHtml(plainText(tag.children))}</code>`
    case 'noparse': return escapeHtml(plainText(tag.children))
    case 'url': {
      const href = tag.value ?? plainText(tag.children)
      return `<a href="${safeHref(href)}">${tag.value === undefined ? escapeHtml(href.trim()) : inlineHtml(tag.children)}</a>`
    }
    case 'email': {
      const address = (tag.value ?? plainText(tag.children)).trim()
      return `<a href="mailto:${escapeHtml(address)}">${tag.value === undefined ? escapeHtml(address) : inlineHtml(tag.children)}</a>`
    }
    // C2-M-050: `[img]` states no alt text, so it writes no alt attribute and its alt text stays unknown.
    case 'img': {
      const alt = imageAlt(tag.value)
      return `<img src="${safeHref(plainText(tag.children))}"${alt === undefined ? '' : ` alt="${escapeHtml(alt)}"`}>`
    }
    case 'youtube': {
      const url = `https://www.youtube.com/watch?v=${encodeURIComponent(plainText(tag.children).trim())}`
      return `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`
    }
    default: return inlineHtml(tag.children)
  }
}

/** A block container's children: block tags stand alone, and inline runs split into paragraphs at blank lines. */
function blocksHtml(items: Item[]): string {
  const out: string[] = []
  let run: Item[] = []
  const flush = (): void => {
    const paragraphs: Item[][] = [[]]
    for (const item of run) {
      if (typeof item !== 'string') { paragraphs.at(-1)?.push(item); continue }
      const parts = item.split(PARAGRAPH_BREAK)
      parts.forEach((part, index) => {
        if (index > 0) paragraphs.push([])
        paragraphs.at(-1)?.push(part)
      })
    }
    for (const paragraph of paragraphs) {
      const html = inlineHtml(paragraph).trim()
      if (html !== '') out.push(`<p>${html}</p>`)
    }
    run = []
  }
  for (const item of items) {
    if (typeof item === 'string') { run.push(item); continue }
    if (!BLOCK.has(item.name)) { run.push(paragraphItem(item)); continue }
    flush()
    out.push(blockTag(item))
  }
  flush()
  return out.join('\n')
}

function blockTag(tag: Tag): string {
  switch (tag.name) {
    case 'hr': return '<hr>'
    case 'code': return codeHtml(tag)
    case 'quote': {
      const quote = `<blockquote>${blocksHtml(tag.children)}</blockquote>`
      const caption = tag.value === undefined ? '' : readAttribution(tag.value).caption
      return caption ? `<figure>${quote}<figcaption>${escapeHtml(caption)}</figcaption></figure>` : quote
    }
    case 'spoiler': return `<div class="spoiler">${blocksHtml(tag.children)}</div>`
    case 'center':
    case 'left':
    case 'right': return `<div style="text-align: ${tag.name};">${blocksHtml(tag.children)}</div>`
    case 'list': return listHtml(tag)
    case 'table': return tableHtml(tag)
    default: return blocksHtml(tag.children)
  }
}

function codeHtml(tag: Tag): string {
  const code = codeValue(tag)
  const language = codeLanguage(tag)
  return `<pre><code${language ? ` class="language-${escapeHtml(language)}"` : ''}>${escapeHtml(code)}</code></pre>`
}

/** Content of a list or table outside its items, rows or cells, written before it so no text is lost. */
function outside(children: Item[], kept: (item: Item) => boolean): string {
  return blocksHtml(children.filter(item => !kept(item)))
}

function listHtml(tag: Tag): string {
  const items = tag.children.filter(item => isTag(item, '*'))
  const ordered = tag.value !== undefined && tag.value !== ''
  const type = ordered && /^[aAiI]$/u.test(tag.value ?? '') ? ` type="${tag.value}"` : ''
  const start = ordered && /^[0-9]+$/u.test(tag.value ?? '') && Number(tag.value) <= MAX_LIST_START &&
    Number(tag.value) !== 1 ? ` start="${tag.value}"` : ''
  const body = items.map(item => `<li>${itemHtml(item.children)}</li>`).join('')
  const list = body === '' ? '' : ordered ? `<ol${type}${start}>${body}</ol>` : `<ul>${body}</ul>`
  return outside(tag.children, item => isTag(item, '*')) + list
}

function itemHtml(items: Item[]): string {
  return itemHasBlocks(items) ? blocksHtml(items) : inlineHtml(items).trim()
}

function cellHtml(items: Item[]): string {
  return cellHasBlocks(items) ? blocksHtml(items) : inlineHtml(items).trim()
}

/** Rows of `[tr]` with `[td]` and `[th]` cells; a first row of header cells only is the table head. */
function tableHtml(tag: Tag): string {
  const rowTags = tag.children.filter(row => isTag(row, 'tr'))
  const before = outside(tag.children, item => isTag(item, 'tr')) +
    rowTags.map(row => outside(row.children, item => isTag(item, 'td', 'th'))).join('')
  const rows = rowTags.map(row => row.children.filter(cell => isTag(cell, 'td', 'th')))
  const rowHtml = (cells: Tag[]): string =>
    `<tr>${cells.map(cell => `<${cell.name}>${cellHtml(cell.children)}</${cell.name}>`).join('')}</tr>`
  const first = rows[0]
  const head = first !== undefined && first.length > 0 && first.every(cell => cell.name === 'th')
  const body = (head ? rows.slice(1) : rows).map(rowHtml).join('')
  const table = rows.some(cells => cells.length > 0)
    ? `<table>${head && first ? `<thead>${rowHtml(first)}</thead>` : ''}${body ? `<tbody>${body}</tbody>` : ''}</table>` : ''
  return before + table
}

/** The items of `input`; exported for the measurements and the route tests. */
export function readItems(input: string, diagnostics: ImportDiagnostic[] = []): Item[] {
  return new BbcodeReader(input.replace(/\r\n?/gu, '\n'), input, diagnostics).read()
}

/** BBCode as the HTML this module writes for it; exported for the measurements. */
export function bbcodeHtml(input: string, diagnostics: ImportDiagnostic[] = []): string {
  return blocksHtml(readItems(input, diagnostics))
}

/** BBCode has no loose list: 0.1 `bbcodeToCarve` wrote every list tight, whatever its items hold. */
function finishBbcode<T extends readonly object[]>(nodes: T): T {
  const pending: unknown[] = [...commentEmptyItems(nodes)]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if (Reflect.get(node, 'type') === 'list') Reflect.set(node, 'spacing', 'tight')
    const children: unknown = Reflect.get(node, 'children')
    if (Array.isArray(children)) append(pending, children as unknown[])
  }
  return nodes
}

export function importBbcode(input: string): ImportResult {
  const length = new TextEncoder().encode(input).length
  if (length > BBCODE_MAX_INPUT_LENGTH) throw new BbcodeInputTooLargeError(length)
  const diagnostics: ImportDiagnostic[] = []
  const items = readItems(input, diagnostics)
  // This HTML is generated here; its byte positions do not locate the BBCode input.
  const result = needsHtmlRoute(input, items)
    ? importHtml(blocksHtml(items), false, { finish: finishBbcode }, false)
    : importBbcodeItems(items, finishBbcode)
  return { ...result, diagnostics: [...diagnostics, ...withoutHtmlRanges(result.diagnostics)] }
}
