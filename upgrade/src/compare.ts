// The comparison of the contract, section 1: two HTML documents are equal when they are equal
// after the attributes of each element are sorted and the whitespace between tags is dropped.
// Text is compared as it is, and so is everything inside `<pre>`. The task class and generated
// list style are dropped on both sides: 0.2 writes them on every boxed item (C2-H-032, U-117).

const TEXT = 0
const OPEN = 1
const CLOSE = 2

interface Token {
  kind: number
  /** The element name of a tag, empty for text. */
  name: string
  /** The normalized tag, or the text. */
  text: string
  /** The source line the 0.2 engine wrote on this element or on the nearest one before it. */
  line: number
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const SOURCE_LINE = 'data-source-line'
const LT = 0x3c
const GT = 0x3e
const QUOTE = 0x22
const SLASH = 0x2f
const LF = 0x0a

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === LF || code === 0x0d
}

function isWhitespace(text: string): boolean {
  for (let at = 0; at < text.length; at++) {
    if (!isSpace(text.charCodeAt(at))) return false
  }
  return true
}

/** End of the tag that starts at `at`: the first `>` outside a quoted value. */
function tagEnd(html: string, at: number): number {
  let quoted = false
  for (let pos = at + 1; pos < html.length; pos++) {
    const code = html.charCodeAt(pos)
    if (code === QUOTE) quoted = !quoted
    else if (code === GT && !quoted) return pos
  }
  return html.length - 1
}

/** The attributes of the tag body `body`, each as written. */
function splitAttributes(body: string, from: number): string[] {
  const parts: string[] = []
  let start = -1
  let quoted = false
  for (let at = from; at <= body.length; at++) {
    const code = at < body.length ? body.charCodeAt(at) : 0x20
    if (code === QUOTE) quoted = !quoted
    if (quoted || !isSpace(code)) {
      if (start < 0) start = at
    } else if (start >= 0) {
      parts.push(body.slice(start, at))
      start = -1
    }
  }
  return parts
}

function nameEnd(body: string): number {
  let at = 0
  while (at < body.length && !isSpace(body.charCodeAt(at))) at++
  return at
}

function lowerAttributeName(part: string): string {
  const equal = part.indexOf('=')
  const end = equal < 0 ? part.length : equal
  for (let at = 0; at < end; at++) {
    const code = part.charCodeAt(at)
    if (code >= 0x41 && code <= 0x5a) return part.slice(0, end).toLowerCase() + part.slice(end)
  }
  return part
}

const TASK_CLASS = 'task'

function isTaskItem(parts: readonly string[]): boolean {
  const classes = parts.find((part) => part.startsWith('class="'))
  return classes !== undefined && classes.slice(7, -1).split(' ').includes(TASK_CLASS)
}

/** Drops the class `task` from the class attribute in `parts`, and the attribute when nothing is left. */
function dropTaskClass(parts: string[]): void {
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!
    if (!part.startsWith('class="')) continue
    const kept = part.slice(7, -1).split(' ').filter((token) => token !== TASK_CLASS && token !== '')
    if (kept.length === 0) parts.splice(index, 1)
    else parts[index] = `class="${kept.join(' ')}"`
    return
  }
}

/** C2-H-032: the generated declaration is presentation, while an authored style still compares. */
function dropTaskStyle(parts: string[]): void {
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!
    if (part === 'style="list-style: none"') { parts.splice(index, 1); return }
    if (part.startsWith('style="list-style: none; ')) {
      parts[index] = `style="${part.slice('style="list-style: none; '.length)}`
      return
    }
  }
}

/** Reads the source line off `parts`, removes it, and returns it, or 0. */
function takeSourceLine(parts: string[]): number {
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!
    if (!part.startsWith(SOURCE_LINE + '="')) continue
    parts.splice(index, 1)
    return Number.parseInt(part.slice(SOURCE_LINE.length + 2), 10)
  }
  return 0
}

function readTag(html: string, start: number, end: number, line: number, normalizeTask: boolean): Token {
  if (html.charCodeAt(start + 1) === SLASH) {
    const name = html.slice(start + 2, end).trim()
    return { kind: CLOSE, name, text: `</${name}>`, line }
  }
  const body = html.slice(start + 1, end)
  const split = nameEnd(body)
  const name = body.slice(0, split)
  const parts = splitAttributes(body, split)
  // HTML attribute names are ASCII case insensitive. Preserve values byte for byte.
  for (let index = 0; index < parts.length; index++) {
    parts[index] = lowerAttributeName(parts[index]!)
  }
  const own = takeSourceLine(parts)
  if (normalizeTask && name === 'li' && isTaskItem(parts)) { dropTaskClass(parts); dropTaskStyle(parts) }
  parts.sort()
  const text = parts.length === 0 ? `<${name}>` : `<${name} ${parts.join(' ')}>`
  return { kind: OPEN, name, text, line: own > 0 ? own : line }
}

function tokenize(html: string, normalizeTask = true): Token[] {
  const tokens: Token[] = []
  let line = 0
  let at = 0
  while (at < html.length) {
    if (html.charCodeAt(at) === LT) {
      const end = tagEnd(html, at)
      const tag = readTag(html, at, end, line, normalizeTask)
      line = tag.line
      tokens.push(tag)
      at = end + 1
      continue
    }
    let end = html.indexOf('<', at)
    if (end < 0) end = html.length
    tokens.push({ kind: TEXT, name: '', text: html.slice(at, end), line })
    at = end
  }
  return tokens
}

interface Frame {
  name: string
  children: number
  /** Index of the open tag, and for a list the number of its items. */
  open: number
  items: number
}

/** The open tags of the items that are the only item of their list. */
function onlyItems(tokens: Token[]): Set<number> {
  const only = new Set<number>()
  const stack: Frame[] = []
  const firstItem = new Map<number, number>()
  tokens.forEach((token, index) => {
    if (token.kind === TEXT || VOID.has(token.name)) return
    if (token.kind === CLOSE) {
      const frame = stack.pop()
      if (frame !== undefined && frame.items === 1) only.add(firstItem.get(frame.open)!)
      return
    }
    const top = stack[stack.length - 1]
    // The note list of the endnotes section is not a list of the document (C2-B-062 does not reach it).
    const section = stack[stack.length - 2]
    const notes = section?.name === 'section' && tokens[section.open]!.text.includes('doc-endnotes')
    if (token.name === 'li' && top !== undefined && !notes) {
      top.items++
      if (top.items === 1) firstItem.set(top.open, index)
    }
    stack.push({ name: token.name, children: 0, open: index, items: 0 })
  })
  return only
}

interface Reduced {
  tokens: Token[]
  /** Later paragraphs of list items that were written with a paragraph element. */
  laterParagraphs: number
}

/**
 * Drops the paragraph element around a later paragraph of a list item, which 0.1 writes bare in
 * a tight list and 0.2 always writes (ruling on U-019), and counts the elements dropped. With
 * `only`, every paragraph element directly in the only item of a list is dropped too: 0.1 could
 * make such a list loose and 0.2 cannot (U-021).
 */
function dropParagraphs(tokens: Token[], only: Set<number>, laterParagraphs = true): Reduced {
  const out: Token[] = []
  const stack: Frame[] = []
  const dropped: boolean[] = []
  let count = 0
  tokens.forEach((token, index) => {
    const top = stack[stack.length - 1]
    if (token.kind === TEXT) {
      if (top !== undefined && !isWhitespace(token.text)) top.children++
      out.push(token)
      return
    }
    if (token.kind === CLOSE) {
      stack.pop()
      if (dropped.pop() !== true) out.push(token)
      return
    }
    const inItem = token.text === '<p>' && top !== undefined && top.name === 'li'
    const later = laterParagraphs && isLaterParagraph(inItem, top)
    const drop = later || (inItem && only.has(top.open))
    if (top !== undefined) top.children++
    if (later) count++
    if (!drop) out.push(token)
    if (VOID.has(token.name)) return
    stack.push({ name: token.name, children: 0, open: index, items: 0 })
    dropped.push(drop)
  })
  return { tokens: out, laterParagraphs: count }
}

function isLaterParagraph(inItem: boolean, top: Frame | undefined): boolean {
  return inItem && top !== undefined && top.children > 0
}

/** Trims the whitespace a pretty printer put at the edges of `text` and after its line breaks. */
function layoutText(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && isSpace(text.charCodeAt(start))) start++
  while (end > start && isSpace(text.charCodeAt(end - 1))) end--
  // Edge whitespace on one line is content: `a <em>b</em>` keeps its space.
  if (!text.slice(0, start).includes('\n')) start = 0
  if (!text.slice(end).includes('\n')) end = text.length
  let out = ''
  let at = start
  while (at < end) {
    const code = text.charCodeAt(at)
    out += text[at]!
    at++
    if (code !== LF) continue
    while (at < end && (text.charCodeAt(at) === 0x20 || text.charCodeAt(at) === 0x09)) at++
  }
  return out
}

/** Merges neighboring text and drops layout whitespace outside verbatim HTML text. */
function settle(tokens: Token[]): Token[] {
  const out: Token[] = []
  let verbatim = 0
  let text = ''
  let line = 0
  const flush = (): void => {
    const laid = verbatim > 0 ? text : layoutText(text)
    if (laid !== '') out.push({ kind: TEXT, name: '', text: laid, line })
    text = ''
  }
  for (const token of tokens) {
    if (token.kind === TEXT) {
      text += token.text
      line = token.line
      continue
    }
    flush()
    if (token.name === 'pre' || token.name === 'code') verbatim += token.kind === OPEN ? 1 : -1
    out.push(token)
  }
  flush()
  return out
}

export interface Difference {
  /** Line of the 0.2 source near the first difference, 0 when none is known. */
  line: number
  expected: string
  actual: string
}

export interface Comparison {
  equal: boolean
  difference: Difference | null
  /** Paragraph elements 0.2 writes around later paragraphs of list items that 0.1 wrote bare. */
  gainedParagraphs: number
}

const CONTEXT = 3

function reducedPair(html01: string, html02: string, singleItems: boolean):
  { a: Token[]; b: Token[]; at: number; gainedParagraphs: number } {
  const oldTokens = tokenize(html01)
  const nextTokens = tokenize(html02)
  const none = new Set<number>()
  const old = dropParagraphs(oldTokens, singleItems ? onlyItems(oldTokens) : none)
  const next = dropParagraphs(nextTokens, singleItems ? onlyItems(nextTokens) : none)
  const a = settle(old.tokens)
  const b = settle(next.tokens)
  const gainedParagraphs = Math.max(0, next.laterParagraphs - old.laterParagraphs)
  const length = Math.min(a.length, b.length)
  let at = 0
  while (at < length && a[at]!.text === b[at]!.text) at++
  return { a, b, at, gainedParagraphs }
}

const isEndnotes = (token: Token): boolean => token.kind === OPEN && token.name === 'section'
  && token.text.includes('doc-endnotes')

/**
 * The 0.2 source line of the first difference `compareHtml` finds, or 0 when it is not placed in a
 * block of the body: no difference, a side that ends first, or a difference in the endnotes.
 */
export function firstDifferenceLine(html01: string, html02: string): number {
  const { a, b, at } = reducedPair(html01, html02, false)
  if (at >= a.length || at >= b.length) return 0
  if (a.slice(0, at + 1).some(isEndnotes) || b.slice(0, at + 1).some(isEndnotes)) return 0
  return b[at]!.line
}

function excerpt(tokens: Token[], at: number): string {
  let out = ''
  for (let index = Math.max(0, at - 1); index < Math.min(tokens.length, at + CONTEXT); index++) out += tokens[index]!.text
  return out
}

/**
 * Compares the HTML of 0.1 for the input with the HTML of 0.2 for the output. With
 * `singleItems` a list of one item compares equal whether its paragraphs are bare or not.
 */
export function compareHtml(html01: string, html02: string, singleItems = false): Comparison {
  const { a, b, at, gainedParagraphs } = reducedPair(html01, html02, singleItems)
  if (at === a.length && at === b.length) return { equal: true, difference: null, gainedParagraphs }
  const line = at < b.length ? b[at]!.line : b.length > 0 ? b[b.length - 1]!.line : 0
  return { equal: false, difference: { line, expected: excerpt(a, at), actual: excerpt(b, at) }, gainedParagraphs }
}

export function htmlTokens(html: string): string[] {
  return settle(tokenize(html, false)).map((token) => token.text)
}

interface ItemParagraphFrame {
  name: string
  open: number
  firstSeen: boolean
  dropped: boolean
}

/** C2-B-062: only the first direct paragraph of the sole item loses its wrapper. */
export function dropOnlyItemParagraphs(html: string): string {
  const tokens = tokenize(html, false)
  const only = onlyItems(tokens)
  const stack: ItemParagraphFrame[] = []
  const out: string[] = []
  tokens.forEach((token, index) => {
    if (token.kind === TEXT) { out.push(token.text); return }
    if (token.kind === CLOSE) {
      const frame = stack.pop()
      if (frame?.dropped !== true) out.push(token.text)
      return
    }
    const parent = stack[stack.length - 1]
    const firstParagraph = token.name === 'p' && parent?.name === 'li' && only.has(parent.open) && !parent.firstSeen
    if (token.name === 'p' && parent?.name === 'li') parent.firstSeen = true
    if (!firstParagraph) out.push(token.text)
    if (!VOID.has(token.name)) stack.push({ name: token.name, open: index, firstSeen: false, dropped: firstParagraph })
  })
  return out.join('')
}

export function compareHtmlExact(old: string, next: string): Comparison {
  const a = settle(tokenize(old, false))
  const b = settle(tokenize(next, false))
  let at = 0
  while (at < a.length && at < b.length && a[at]?.text === b[at]?.text) at++
  if (at === a.length && at === b.length) return { equal: true, difference: null, gainedParagraphs: 0 }
  const line = at < b.length ? b[at]?.line ?? 0 : b[b.length - 1]?.line ?? 0
  return { equal: false, difference: { line, expected: excerpt(a, at), actual: excerpt(b, at) }, gainedParagraphs: 0 }
}

export interface KeptParagraphs {
  html: string
  applied: string[]
  /** The 0.2 source line of each `<p>` added, 0 when the 0.2 HTML names none. */
  lines: number[]
}

const isBareImage = (token: Token | undefined): boolean => token?.kind === OPEN && token.name === 'img'

/** The index of the `</p>` that closes the paragraph opened at `open`, or -1. */
function paragraphClose(tokens: Token[], open: number): number {
  let depth = 0
  for (let at = open + 1; at < tokens.length; at++) {
    const token = tokens[at]!
    if (token.kind === OPEN && !VOID.has(token.name)) depth++
    else if (token.kind === CLOSE && depth > 0) depth--
    else if (token.kind === CLOSE) return token.name === 'p' ? at : -1
  }
  return -1
}

interface Open { name: string; content: boolean }

/** Copies an equal token and tracks which open element holds content. */
function follow(token: Token, stack: Open[]): void {
  const top = stack[stack.length - 1]
  if (token.kind === CLOSE) stack.pop()
  else if (top !== undefined && (token.kind === OPEN || !isWhitespace(token.text))) top.content = true
  if (token.kind === OPEN && !VOID.has(token.name)) stack.push({ name: token.name, content: false })
}

/**
 * The index of the `</p>` of a paragraph that opens at `to` in `target` and that C2-H-018 keeps where `source`
 * at `at` has it bare, or -1.
 */
function keptParagraph(source: Token[], at: number, target: Token[], to: number, parent: Open | undefined): number {
  if (target[to]!.text !== '<p>' || parent === undefined || parent.content) return -1
  if (parent.name !== 'li' && parent.name !== 'dd') return -1
  const close = paragraphClose(target, to)
  if (close < 0) return -1
  const content = target.slice(to + 1, close)
  const images = content.length > 0
    && content.every((token) => isBareImage(token) || token.kind === TEXT && isWhitespace(token.text))
  // The following image must stand right after the paragraph in the 0.1 item as well.
  const before = parent.name === 'li' && isBareImage(target[close + 1])
    && source[at + content.length]?.text === target[close + 1]!.text
  if (!images && !before) return -1
  return content.every((token, index) => source[at + index]?.text === token.text) ? close : -1
}

/**
 * U-444 (C2-H-018): 0.2 keeps the `<p>` of the first paragraph of a tight item or of a one-block
 * description when its bare content would be only images and whitespace (Exception C2-M-013), or
 * when a bare block image of the same item follows it (C2-M-012); 0.1 wrote both bare.
 */
export function keepImageParagraphs(old: string, next: string): KeptParagraphs {
  const source = settle(tokenize(old, false))
  const target = settle(tokenize(next, false))
  const out: string[] = []
  const lines: number[] = []
  const stack: Open[] = []
  let at = 0
  let to = 0
  while (at < source.length && to < target.length) {
    if (source[at]!.text === target[to]!.text) {
      follow(source[at]!, stack)
      out.push(source[at]!.text)
      at++
      to++
      continue
    }
    const parent = stack[stack.length - 1]
    const close = keptParagraph(source, at, target, to, parent)
    if (close < 0) break
    const content = target.slice(to + 1, close).map((token) => token.text)
    out.push('<p>', ...content, '</p>')
    lines.push(target[to]!.line)
    parent!.content = true
    at += content.length
    to = close + 1
  }
  for (; at < source.length; at++) out.push(source[at]!.text)
  return { html: lines.length > 0 ? out.join('') : old, applied: lines.length > 0 ? ['U-444'] : [], lines }
}
