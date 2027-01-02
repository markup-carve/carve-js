// Producer-specific HTML cleanup before the generic importer reads semantic elements.
import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { stylePieces, trimCss, type StylePiece } from './html-css.ts'
import { attr, content, isBlank, isComment, isElement, isText } from './html-dom.ts'
import { isBlockElement } from './html-elements.ts'

type Parent = Html.ParentNode
type OrderedStyle = 'a' | 'A' | 'i' | 'I'
interface WordItem {
  key: string
  level: number
  marker: string
  tag: 'ol' | 'ul'
  style?: OrderedStyle
  delimiter?: '.' | ')'
  start?: number
}
interface ListFrame {
  list: Html.Element
  last: Html.Element | null
  key: string
  tag: 'ol' | 'ul'
  style: OrderedStyle | undefined
  delimiter: '.' | ')' | undefined
  next: number | undefined
}

function element(tag: string, children: Html.ChildNode[], start?: number): Html.Element {
  const attrs = start === undefined ? [] : [{ name: 'start', value: String(start) }]
  const node = defaultTreeAdapter.createElement(tag, html.NS.HTML, attrs)
  node.childNodes = children
  for (const child of children) child.parentNode = node
  return node
}

export function replaceChildren(parent: Parent, children: Html.ChildNode[]): void {
  parent.childNodes = children
  for (const child of children) child.parentNode = parent
}

/** A declaration compared by `name` and `value`, without comments, and written as `text`; both are empty for a lone comment. */
interface Declaration { name: string, value: string, text: string }

/** `name: value` of a piece with comments, which stay as written; `colon` is its offset in the bare text. */
function commentedText({ text, runs }: StylePiece, colon: number): string {
  let name = ''
  let from = 0
  let left = colon
  for (const [at, run] of runs.entries()) {
    const comment = at % 2 === 1
    if (!comment && run.length > left) {
      return `${trimCss(name + run.slice(0, left).toLowerCase())}: ${trimCss(text.slice(from + left + 1))}`
    }
    name += comment ? run : run.toLowerCase()
    from += run.length
    if (!comment) left -= run.length
  }
  return trimCss(text)
}

function declaration(piece: StylePiece): Declaration[] {
  const { text, bare, runs } = piece
  const colon = bare.indexOf(':')
  if (colon < 0) return runs.length > 1 ? [{ name: '', value: '', text: trimCss(text) }] : []
  const name = trimCss(bare.slice(0, colon)).toLowerCase()
  const value = trimCss(bare.slice(colon + 1))
  return [{ name, value, text: runs.length > 1 ? commentedText(piece, colon) : `${name}: ${value}` }]
}

function declarations(style: string): Declaration[] { return stylePieces(style).flatMap(declaration) }

/** The `style` attribute of the declarations kept, or none when none is left. */
function styleAttr(kept: Declaration[]): Html.Element['attrs'] {
  return kept.length === 0 ? [] : [{ name: 'style', value: kept.map(({ text }) => text).join('; ') }]
}

function styleOf(node: Html.Element, key: string): string | undefined {
  const style = attr(node, 'style')
  // A comment can stand inside the name.
  if (style === undefined || !style.toLowerCase().includes(key) && !style.includes('/*')) return undefined
  return declarations(style).filter(({ name }) => name === key).at(-1)?.value
}

function textOf(node: Html.ChildNode): string {
  if (isText(node)) return node.value
  return isElement(node) ? content(node).map(textOf).join('') : ''
}

function markerOf(node: Html.Element): string | undefined {
  const pending = [...content(node)]
  for (let child = pending.pop(); child !== undefined; child = pending.pop()) {
    if (!isElement(child)) continue
    if (styleOf(child, 'mso-list')?.toLowerCase() === 'ignore') return textOf(child).trim()
    pending.push(...content(child))
  }
  return undefined
}

const ROMAN = /^(?=[IVXLCDM]+$)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/i
const ROMAN_VALUES: Readonly<Record<string, number>> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }

function romanValue(marker: string): number {
  const letters = marker.toUpperCase().split('')
  return letters.reduce((total, letter, at) => {
    const value = ROMAN_VALUES[letter] ?? 0
    return total + (value < (ROMAN_VALUES[letters[at + 1] ?? ''] ?? 0) ? -value : value)
  }, 0)
}

function alphabeticValue(marker: string): number {
  return marker.toUpperCase().split('').reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0)
}

function letterMarker(value: string, delimiter: '.' | ')', hint?: OrderedStyle): Pick<WordItem, 'tag' | 'style' | 'delimiter' | 'start'> {
  const roman = ROMAN.test(value) && (hint === 'i' || hint === 'I'
    || hint !== 'a' && hint !== 'A' && (value.length > 1 || value.toUpperCase() === 'I'))
  if (roman) return { tag: 'ol', delimiter, style: value === value.toUpperCase() ? 'I' : 'i',
    start: romanValue(value) }
  return { tag: 'ol', delimiter, style: value === value.toUpperCase() ? 'A' : 'a',
    start: alphabeticValue(value) }
}

function markerParts(marker: string): { value: string, delimiter: '.' | ')' } | undefined {
  const compound = marker.match(/^(?:[0-9A-Za-z]+[.)]){2,}/)?.[0]
  if (compound !== undefined) {
    const last = [...compound.matchAll(/([0-9A-Za-z]+)([.)])/g)].at(-1)
    if (last?.[1] !== undefined) return { value: last[1], delimiter: last[2] === ')' ? ')' : '.' }
  }
  const match = marker.match(/^(?:\(([0-9A-Za-z]+)\)|([0-9A-Za-z]+)([.)]))/)
  const value = match?.[1] ?? match?.[2]
  if (value === undefined) return undefined
  return { value, delimiter: match?.[1] === undefined && match?.[3] === '.' ? '.' : ')' }
}

function orderedMarker(marker: string, hint?: OrderedStyle): Pick<WordItem, 'tag' | 'style' | 'delimiter' | 'start'> {
  const parts = markerParts(marker)
  if (parts === undefined) return { tag: 'ul' }
  const { value, delimiter } = parts
  if (/^\d+$/.test(value)) return { tag: 'ol', delimiter, start: Number(value) }
  return letterMarker(value, delimiter, hint)
}

function wordItem(node: Html.ChildNode): WordItem | undefined {
  if (!isElement(node) || node.tagName !== 'p' && !/^h[1-6]$/.test(node.tagName)) return undefined
  const value = styleOf(node, 'mso-list')
  const match = value?.match(/\b(l\d+)\s+level(\d+)\s+(lfo\d+)\b/i)
  if (!match) return undefined
  const marker = markerOf(node) ?? ''
  return { key: `${match[1]}:${match[3]}`, level: Math.max(1, Number(match[2])), marker,
    ...orderedMarker(marker) }
}

/** Whether `wordPaste` makes a list item of the paragraph. */
export function isWordItem(node: Html.Element): boolean { return wordItem(node) !== undefined }

/** Whether generated marker content follows the comment `node`, by `generated` before it; null for no marker comment. */
function markerRegion(node: Html.ChildNode, generated: boolean): boolean | null {
  if (!isComment(node)) return null
  const start = node.data.search(/\[if !supportLists\]/i)
  // A browser keeps a region that no browser shows as one comment, its end included.
  if (start >= 0) return generated || !/\[endif\]/i.test(node.data.slice(start))
  return /\[endif\]/i.test(node.data) ? false : null
}

function dropWordMarker(parent: Parent): boolean {
  let generated = false
  let removed = false
  const kept: Html.ChildNode[] = []
  for (const child of parent.childNodes) {
    const region = markerRegion(child, generated)
    if (region !== null) { generated = region; removed = true; continue }
    if (generated) { removed = true; continue }
    if (isElement(child)) {
      if (styleOf(child, 'mso-list')?.toLowerCase() === 'ignore') { removed = true; continue }
      const childRemoved = dropWordMarker(child)
      if (child.tagName === 'span' && content(child).length === 0 && childRemoved
        && attr(child, 'id') === undefined && attr(child, 'name') === undefined) {
        removed = true
        continue
      }
      removed ||= childRemoved
    }
    kept.push(child)
  }
  replaceChildren(parent, kept)
  return removed
}

function cleanWordAttrs(node: Html.Element): void {
  node.attrs = node.attrs.flatMap(entry => {
    if (entry.name === 'class') {
      const names = entry.value.split(/\s+/).filter(name => name !== '' && !/^Mso/i.test(name))
      return names.length ? [{ name: 'class', value: names.join(' ') }] : []
    }
    if (entry.name === 'style') {
      return styleAttr(declarations(entry.value).filter(({ name }) => !name.startsWith('mso-')))
    }
    return [entry]
  })
}

function listItem(block: Html.Element): Html.Element {
  const item = element('li', block.tagName === 'p' ? content(block) : [block])
  if (block.tagName === 'p') {
    item.attrs = [...block.attrs]
    cleanWordAttrs(item)
  } else cleanWordAttrs(block)
  return item
}

class WordRun {
  readonly output: Html.ChildNode[] = []
  private readonly frames: ListFrame[] = []
  private readonly rawHtml: boolean
  private baseLevel: number | undefined

  constructor(rawHtml: boolean) { this.rawHtml = rawHtml }

  private addOther(child: Html.ChildNode): void {
    if (this.frames.length > 0 && isBlank(child)) return
    if (this.frames.length > 0 && isComment(child)) {
      if (this.rawHtml) { this.frames.length = 0; this.baseLevel = undefined }
      this.output.push(child)
      return
    }
    this.frames.length = 0
    this.baseLevel = undefined
    this.output.push(child)
  }

  private continues(frame: ListFrame, info: WordItem): boolean {
    return frame.key === info.key && frame.tag === info.tag && frame.style === info.style
      && frame.delimiter === info.delimiter
      && (info.start === undefined || frame.next === undefined || info.start === frame.next)
  }

  private frameFor(info: WordItem, level: number): ListFrame {
    const previous = this.frames[level - 1]
    if (previous !== undefined && this.continues(previous, info)) return previous
    const list = element(info.tag, [], info.tag === 'ol' && info.start !== 1 ? info.start : undefined)
    if (info.style) list.attrs.push({ name: 'type', value: info.style })
    if (info.delimiter === ')') list.attrs.push({ name: 'data-delim', value: ')' })
    const owner = this.frames[level - 2]?.last
    if (owner === undefined || owner === null) this.output.push(list)
    else { owner.childNodes.push(list); list.parentNode = owner }
    const frame = { list, last: null, key: info.key, tag: info.tag, style: info.style,
      delimiter: info.delimiter, next: undefined }
    this.frames[level - 1] = frame
    return frame
  }

  add(child: Html.ChildNode, info: WordItem | undefined, next?: WordItem): void {
    if (info === undefined || !isElement(child)) { this.addOther(child); return }
    dropWordMarker(child)
    this.baseLevel ??= info.level
    const level = Math.min(Math.max(1, info.level - this.baseLevel + 1), this.frames.length + 1)
    const previous = this.frames[level - 1]
    const hint = previous?.key === info.key ? followingStyle(previous, info, next) : sequenceHint(info, next)
    const resolved = { ...info, ...orderedMarker(info.marker, hint) }
    this.frames.length = Math.min(this.frames.length, level)
    const frame = this.frameFor(resolved, level)
    const item = listItem(child)
    frame.list.childNodes.push(item)
    item.parentNode = frame.list
    frame.last = item
    frame.next = resolved.start === undefined ? undefined : resolved.start + 1
  }
}

function alphabeticSuccessor(first: string, second: string): boolean {
  return first.length === 1 && second.length === 1 && /^[A-Za-z]$/.test(first)
    && /^[A-Za-z]$/.test(second) && alphabeticValue(second) === alphabeticValue(first) + 1
}

function romanSuccessor(first: string, second: string): boolean {
  return first.length === 1 && second.length >= 2 && ROMAN.test(first) && ROMAN.test(second)
    && romanValue(second) === romanValue(first) + 1
}

function sequenceHint(info: WordItem, next?: WordItem): OrderedStyle | undefined {
  if (next?.key !== info.key || next.level !== info.level) return undefined
  const first = markerParts(info.marker)
  const second = markerParts(next.marker)
  if (first === undefined || second === undefined || first.delimiter !== second.delimiter
    || (first.value === first.value.toUpperCase()) !== (second.value === second.value.toUpperCase())) return undefined
  const upper = first.value === first.value.toUpperCase()
  if (alphabeticSuccessor(first.value, second.value)) return upper ? 'A' : 'a'
  if (romanSuccessor(first.value, second.value)) return upper ? 'I' : 'i'
  return undefined
}

/**
 * C2-M-102: the style to read a marker by behind `previous`. An alphabetic list hands its style on only to its next
 * value, as in `h.` and `i.`; any other marker begins a list and is read on its own.
 */
function followingStyle(previous: ListFrame, info: WordItem, next?: WordItem): OrderedStyle | undefined {
  const { style, delimiter } = previous
  if (style === undefined) return sequenceHint(info, next)
  const read = orderedMarker(info.marker, style)
  if (read.style === style && read.delimiter === delimiter && read.start === previous.next) return style
  return sequenceHint(info, next) ?? (style === 'i' || style === 'I' ? style : undefined)
}

function wordLists(parent: Parent, rawHtml: boolean): void {
  const run = new WordRun(rawHtml)
  const children = parent.childNodes
  const items = children.map(wordItem)
  const following: Array<WordItem | undefined> = children.map(() => undefined)
  const nextAtLevel = new Map<string, WordItem>()
  for (let at = children.length - 1; at >= 0; at--) {
    const child = children[at]
    if (child === undefined) continue
    const item = items[at]
    if (item !== undefined) {
      const key = `${item.key}:${item.level}`
      following[at] = nextAtLevel.get(key)
      nextAtLevel.set(key, item)
    } else if (!isBlank(child) && !(isComment(child) && !rawHtml)) nextAtLevel.clear()
  }
  for (let at = 0; at < children.length; at++) {
    const child = children[at]
    if (child !== undefined) run.add(child, items[at], following[at])
  }
  replaceChildren(parent, run.output)
}

function visitWord(parent: Parent, rawHtml: boolean): void {
  wordLists(parent, rawHtml)
  for (const child of parent.childNodes) if (isElement(child)) {
    cleanWordAttrs(child)
    visitWord(child, rawHtml)
  }
}

/** C2-M-102: read on the input, before another pass drops a paragraph that marks it. */
export function isWordClipboard(root: Parent): boolean {
  const pending = [...root.childNodes]
  for (let child = pending.pop(); child !== undefined; child = pending.pop()) {
    if (isComment(child) && child.data.includes('StartFragment')) return true
    if (isElement(child)) {
      if ((child.tagName === 'p' || /^h[1-6]$/.test(child.tagName))
        && styleOf(child, 'mso-list') !== undefined) return true
      pending.push(...content(child))
    }
  }
  return false
}

export function wordPaste(root: Parent, rawHtml: boolean): void {
  visitWord(root, rawHtml)
}

interface DocsState {
  bold: boolean
  italic: boolean
  unmappedWeight: boolean
  unmappedStyle: boolean
}

interface DocsRun {
  node: Html.ChildNode
  bold: boolean
  italic: boolean
}

const PLAIN_DOCS: DocsState = { bold: false, italic: false, unmappedWeight: false, unmappedStyle: false }
const DOCS_TABLE_BOUNDARIES: ReadonlySet<string> = new Set(['tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'colgroup', 'col'])

/** The effective value of a property, in lower case. */
function lastValue(style: Declaration[], key: string): string | undefined {
  return style.filter(({ name }) => name === key).at(-1)?.value.toLowerCase()
}

function normalWeight(weight: string | undefined): boolean {
  return weight === 'normal' || weight !== undefined && /^\d+$/.test(weight) && Number(weight) < 600
}

function boldWeight(weight: string | undefined): boolean {
  return weight === 'bold' || weight !== undefined && /^\d+$/.test(weight) && Number(weight) >= 600
}

function unmappedDocsStyle(inherited: DocsState, style: Declaration[],
  weight: string | undefined, fontStyle: string | undefined): Pick<DocsState, 'unmappedWeight' | 'unmappedStyle'> {
  const fontShorthand = style.some(({ name }) => name === 'font')
  return {
    unmappedWeight: inherited.unmappedWeight || fontShorthand
      || weight !== undefined && !boldWeight(weight) && !normalWeight(weight),
    unmappedStyle: inherited.unmappedStyle || fontShorthand
      || fontStyle !== undefined && fontStyle !== 'italic' && fontStyle !== 'normal',
  }
}

function spanDocsStyle(node: Html.Element, inherited: DocsState, style: Declaration[],
  weight: string | undefined, fontStyle: string | undefined): DocsState {
  const { unmappedWeight, unmappedStyle } = unmappedDocsStyle(inherited, style, weight, fontStyle)
  const bold = boldWeight(weight) ? true : normalWeight(weight) ? false : inherited.bold
  const italic = fontStyle === 'italic' ? true : fontStyle === 'normal' ? false : inherited.italic
  const consumeWeight = !unmappedWeight && (boldWeight(weight) || normalWeight(weight))
  const consumeStyle = !unmappedStyle && (fontStyle === 'italic' || fontStyle === 'normal')
  const kept = style.filter(({ name }) => !(name === 'font-weight' && consumeWeight)
    && !(name === 'font-style' && consumeStyle))
  node.attrs = node.attrs.flatMap(entry => entry.name !== 'style' ? [entry] : styleAttr(kept))
  return { bold, italic, unmappedWeight, unmappedStyle }
}

function docsStyle(node: Html.Element, inherited: DocsState, style: Declaration[]): DocsState {
  const weight = lastValue(style, 'font-weight')
  const fontStyle = lastValue(style, 'font-style')
  const fontShorthand = style.some(({ name }) => name === 'font')
  if (node.tagName !== 'span') return {
    ...inherited,
    unmappedWeight: inherited.unmappedWeight || weight !== undefined || fontShorthand,
    unmappedStyle: inherited.unmappedStyle || fontStyle !== undefined || fontShorthand,
  }
  return spanDocsStyle(node, inherited, style, weight, fontStyle)
}

function wrapDocsRun(children: Html.ChildNode[], bold: boolean, italic: boolean): Html.ChildNode[] {
  if (children.length === 0) return []
  const inner = italic ? [element('em', children)] : children
  return bold ? [element('strong', inner)] : inner
}

function finalizeDocsRuns(runs: DocsRun[]): Html.ChildNode[] {
  const output: Html.ChildNode[] = []
  let pending: Html.ChildNode[] = []
  let bold = false
  let italic = false
  const flush = (): void => {
    output.push(...wrapDocsRun(pending, bold, italic))
    pending = []
  }
  for (const run of runs) {
    if (pending.length > 0 && (run.bold !== bold || run.italic !== italic)) flush()
    bold = run.bold
    italic = run.italic
    pending.push(run.node)
  }
  flush()
  return output
}

function docsChildren(parent: Parent, state: DocsState): DocsRun[] {
  return parent.childNodes.flatMap(child => docsNode(child, state))
}

function uniformDocsInline(node: Html.Element, runs: DocsRun[], first: DocsRun,
  inherited: DocsState, semanticSpan: boolean): DocsRun[] {
  replaceChildren(node, runs.map(run => run.node))
  if (semanticSpan && (first.bold || first.italic)) {
    node.tagName = first.bold ? 'strong' : 'em'
    node.nodeName = node.tagName
    if (first.bold && first.italic) replaceChildren(node, [element('em', content(node))])
    return [{ node, bold: false, italic: false }]
  }
  if (node.tagName === 'a' && ((first.bold && !inherited.bold) || (first.italic && !inherited.italic))) {
    replaceChildren(node, finalizeDocsRuns(runs))
    return [{ node, bold: false, italic: false }]
  }
  return [{ node, bold: first.bold, italic: first.italic }]
}

function semanticDocsInline(node: Html.Element, runs: DocsRun[], first: DocsRun): DocsRun {
  replaceChildren(node, runs.map(run => run.node))
  const isBold = node.tagName === 'strong' || node.tagName === 'b'
  const isItalic = node.tagName === 'em' || node.tagName === 'i'
  if ((!first.bold && isBold) || (!first.italic && isItalic)) {
    node.tagName = 'span'
    node.nodeName = 'span'
    return { node, bold: first.bold, italic: first.italic }
  }
  return { node, bold: first.bold && !isBold, italic: first.italic && !isItalic }
}

function docsInline(node: Html.Element, state: DocsState, inherited: DocsState, semanticSpan: boolean): DocsRun[] {
  const runs = docsChildren(node, state)
  if (runs.length === 0) return [{ node, bold: state.bold, italic: state.italic }]
  const first = runs[0]
  if (first !== undefined && runs.every(run => run.bold === first.bold && run.italic === first.italic)) {
    if (node.tagName === 'strong' || node.tagName === 'b' || node.tagName === 'em' || node.tagName === 'i') {
      return [semanticDocsInline(node, runs, first)]
    }
    return uniformDocsInline(node, runs, first, inherited, semanticSpan)
  }
  if (node.tagName === 'strong' || node.tagName === 'b' || node.tagName === 'em' || node.tagName === 'i') {
    node.tagName = 'span'
    node.nodeName = 'span'
  }
  replaceChildren(node, finalizeDocsRuns(runs))
  return [{ node, bold: false, italic: false }]
}

function semanticDocsFlags(node: Html.Element, inherited: DocsState, style: Declaration[]): {
  bold: boolean; italic: boolean; span: boolean
} {
  return {
    bold: node.tagName === 'strong' || node.tagName === 'b',
    italic: node.tagName === 'em' || node.tagName === 'i',
    span: node.tagName === 'span' && !inherited.bold && !inherited.italic
      && (boldWeight(lastValue(style, 'font-weight')) || lastValue(style, 'font-style') === 'italic'),
  }
}

function transparentDocs(node: Html.Element, state: DocsState, bold: boolean, italic: boolean): DocsRun[] | undefined {
  if (bold || italic) {
    const parent = node.parentNode
    if (node.tagName === 'strong' && parent !== undefined && parent !== null && 'tagName' in parent
      && parent.tagName === 'span' && /^(mention|tag)(?:\s|$)/.test(attr(parent, 'class') ?? '')) return undefined
    if (node.attrs.length === 0) return docsChildren(node, state)
  }
  return node.tagName === 'span' && node.attrs.length === 0 ? docsChildren(node, state) : undefined
}

function docsNode(node: Html.ChildNode, inherited: DocsState): DocsRun[] {
  if (!isElement(node)) return [{ node, bold: inherited.bold, italic: inherited.italic }]
  const docsCarrier = node.tagName === 'b' && attr(node, 'id')?.startsWith('docs-internal-guid-')
  if (docsCarrier) return docsChildren(node, inherited)
  const style = declarations(attr(node, 'style') ?? '')
  const semantic = semanticDocsFlags(node, inherited, style)
  const state = docsStyle(node, { ...inherited, bold: inherited.bold || semantic.bold,
    italic: inherited.italic || semantic.italic }, style)
  if (isBlockElement(node) || DOCS_TABLE_BOUNDARIES.has(node.tagName)) {
    replaceChildren(node, finalizeDocsRuns(docsChildren(node, state)))
    return [{ node, bold: false, italic: false }]
  }
  const transparent = transparentDocs(node, state, semantic.bold, semantic.italic)
  return transparent ?? docsInline(node, state, inherited, semantic.span)
}

export function googleDocsPaste(root: Parent): void {
  replaceChildren(root, finalizeDocsRuns(docsChildren(root, PLAIN_DOCS)))
}
