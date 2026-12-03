import type { Event, Token } from 'micromark-util-types'

interface Label { raw: string, start: number, end: number }
interface Edit { start: number, end: number, text: string }
export interface TableLabels { input: string, footnotes: Map<string, string>, originalOffset: (at: number) => number }
interface State { serial: number, edits: Edit[], footnotes: Map<string, string>,
  assigned: Map<number, string> }

interface Line { text: string, start: number, code: boolean, raw: boolean }

function linesOf(input: string, codeLines: ReadonlySet<number>): Line[] {
  const lines: Line[] = []
  let start = 0
  // Micromark also counts a lone carriage return as a line ending.
  let number = 1
  for (let at = 0; at <= input.length; at++) {
    if (at !== input.length && input.charCodeAt(at) !== 10) continue
    const text = input.slice(start, at).replace(/\r$/u, '')
    lines.push({ text, start, code: codeLines.has(number), raw: false })
    number += text.includes('\r') ? text.split('\r').length : 1
    start = at + 1
  }
  if (input.includes('<')) markRawBlocks(lines)
  return lines
}

const HTML_BLOCK_TAGS = new Set(('address article aside blockquote body div details dl fieldset figcaption figure footer form '
  + 'h1 h2 h3 h4 h5 h6 header hr li main nav ol p section table ul').split(' '))
const HTML_RAW = /^<(script|pre|style|textarea)\b/iu

function rawStart(text: string): { closing: string, untilBlank: boolean } | null {
  const raw = HTML_RAW.exec(text)?.[1]
  if (raw !== undefined) {
    const end = `</${raw.toLowerCase()}>`
    return { closing: text.toLowerCase().includes(end) ? '' : end, untilBlank: false }
  }
  if (text.startsWith('<!--')) return { closing: text.includes('-->') ? '' : '-->', untilBlank: false }
  const tag = /^<\/?([a-z][a-z0-9-]*)\b/iu.exec(text)?.[1]?.toLowerCase()
  if (tag === undefined) return null
  const complete = htmlEnd(text, 0)
  return HTML_BLOCK_TAGS.has(tag) || complete > 0 && text.slice(complete).trim() === ''
    ? { closing: '', untilBlank: true } : null
}

interface RawState { closing: string, untilBlank: boolean }

function activeRawBlock(line: Line, text: string, state: RawState): boolean {
  if (state.closing !== '') {
    line.raw = true
    if (text.toLowerCase().includes(state.closing)) state.closing = ''
    return true
  }
  if (!state.untilBlank) return false
  if (text === '') state.untilBlank = false
  else line.raw = true
  return true
}

function markRawBlocks(lines: Line[]): void {
  const state: RawState = { closing: '', untilBlank: false }
  for (const line of lines) {
    const text = tableLine(line.text)
    if (activeRawBlock(line, text, state)) continue
    const start = line.code ? null : rawStart(text)
    if (start === null) continue
    line.raw = true
    state.closing = start.closing
    state.untilBlank = start.untilBlank
  }
}

function definitions(lines: Line[], rows: Set<number>): { links: Label[], footnotes: Label[] } {
  const found: { links: Label[], footnotes: Label[] } = { links: [], footnotes: [] }
  let paragraph = false
  let quote = 0
  for (const line of lines) {
    const content = tableLine(line.text)
    const depth = quoteDepth(line.text)
    if (depth !== quote) paragraph = false
    quote = depth
    if (line.code || line.raw || rows.has(line.start) || content === '') { paragraph = false; continue }
    const match = /^ {0,3}\[([^\]\n]+)\]:/u.exec(content)
    // A footnote definition interrupts a paragraph; a link reference definition does not.
    if (match !== null && (!paragraph || match[1]!.startsWith('^'))) {
      paragraph = addDefinition(found, line, content, match)
      continue
    }
    paragraph = !closesParagraph(content, paragraph)
  }
  return found
}

function addDefinition(found: { links: Label[], footnotes: Label[] }, line: Line, content: string,
  match: RegExpExecArray): boolean {
  const raw = match[1]!
  const start = line.start + line.text.indexOf(content) + match[0].indexOf(raw)
  const label = { raw, start, end: start + raw.length }
  if (!raw.startsWith('^')) { found.links.push(label); return false }
  found.footnotes.push({ ...label, raw: raw.slice(1), start: start + 1 })
  const body = content.slice(match[0].length).trim()
  return body !== '' && !closesParagraph(body, false)
}

function closesParagraph(content: string, paragraph: boolean): boolean {
  return /^(?:#{1,6}(?:[ \t]|$)|[-+*][ \t]|[0-9]+[.)][ \t])/u.test(content)
    || /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(content)
    || paragraph && /^=+$/u.test(content)
}

function tableLine(text: string): string {
  return text.replace(/^ {0,3}(?:>[ \t]*)*/u, '').trim()
}

function quoteContent(text: string): string {
  const prefix = /^ {0,3}(?:>[ \t]?)+/u.exec(text)?.[0]
  return prefix === undefined ? text : text.slice(prefix.length)
}

function quoteDepth(text: string): number {
  const prefix = text.slice(0, text.length - quoteContent(text).length)
  return prefix.split('>').length - 1
}

function delimiter(text: string): boolean {
  if (!text.includes('---') || !text.includes('|')) return false
  const line = tableLine(text)
  return line.includes('|') && /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?$/u.test(line)
}

function columns(text: string, consumeSlash = false): number {
  const row = cellLine(text).replace(/^\|/u, '').replace(/\|$/u, '')
  let count = 1
  for (let at = 0; at < row.length; at++) {
    if (row[at] === '|' && !(consumeSlash ? row[at - 1] === '\\' : isEscaped(row, at))) count++
  }
  return count
}

function cellLine(text: string): string {
  return tableLine(text).replace(/^(?:[-+*] |[0-9]+[.)] )/u, '').trim()
}

function sameTableContext(header: string, delimiterLine: string): boolean {
  if (quoteDepth(header) !== quoteDepth(delimiterLine)) return false
  const item = /^ {0,3}(?:[-+*]|[0-9]+[.)])[ \t]/u.exec(quoteContent(header))?.[0]
  if (item === undefined) return true
  const indent = /^ */u.exec(quoteContent(delimiterLine))?.[0].length ?? 0
  return indent >= item.length
}

function startsBlock(text: string): boolean {
  const content = quoteContent(text).trimStart()
  return /^(?:[-+*][ \t]|[0-9]+[.)][ \t]|#{1,6}(?:[ \t]|$)|\[\^?[^\]\n]+\]:|`{3}|~{3}|:{3})/u.test(content)
}

function isEscaped(text: string, at: number): boolean {
  let slashes = 0
  for (let previous = at - 1; text[previous] === '\\'; previous--) slashes++
  return slashes % 2 !== 0
}

function tableOpens(lines: Line[], at: number, consumeSlash = false): boolean {
  if (at === 0) return false
  const header = lines[at - 1]!
  const separator = lines[at]!
  if (/^#{1,6}(?:[ \t]|$)/u.test(quoteContent(header.text).trimStart())) return false
  return !header.code && !header.raw && !separator.code && !separator.raw
    && delimiter(separator.text) && cellLine(header.text) !== ''
    && columns(header.text, consumeSlash) === columns(separator.text) && sameTableContext(header.text, separator.text)
}

function tableContinues(header: Line, line: Line): boolean {
  return !line.code && !line.raw && tableLine(line.text).includes('|')
    && !startsBlock(line.text) && sameTableContext(header.text, line.text)
}

function tableRows(lines: Line[], consumeSlash = false): Line[] {
  const rows: Line[] = []
  for (let at = 0; at < lines.length; at++) {
    if (!tableOpens(lines, at, consumeSlash)) continue
    const header = lines[at - 1]!
    rows.push(header, lines[at]!)
    for (let next = at + 1; next < lines.length && tableContinues(header, lines[next]!); next++) rows.push(lines[next]!)
  }
  return rows
}

/** A GFM table consumes one slash before a pipe at every run length (the released cmark-gfm reading). */
export function gfmTablePipeEscapes(input: string, codeLines: ReadonlySet<number>):
  { input: string, originalOffset: (at: number) => number } {
  if (!input.includes('\\|')) return { input, originalOffset: at => at }
  const rows = tableRows(linesOf(input, codeLines), true)
  if (rows.length === 0) return { input, originalOffset: at => at }
  const edits: Edit[] = []
  for (const row of rows) {
    for (const match of row.text.matchAll(/(\\+)\|/gu)) {
      const slashes = match[1]!.length
      if (slashes % 2 === 1) continue
      edits.push({ start: row.start + match.index, end: row.start + match.index + slashes,
        text: '\\'.repeat(slashes - 1) })
    }
  }
  return apply(input, edits)
}

/** A table consumes one slash inside code too; Micromark otherwise consumes the replacement escape twice. */
export function gfmTableCodeBackslashes(input: string, events: readonly Event[], authored: (token: Token) => string,
  html: string): string {
  if (!input.includes('\\|') || !input.includes('`')) return html
  const spans: boolean[][] = []
  let tables = 0
  for (const [kind, token] of events) {
    if (token.type === 'table') tables += kind === 'enter' ? 1 : -1
    if (kind !== 'exit' || token.type !== 'codeText' || tables === 0) continue
    spans.push([...authored(token).matchAll(/(\\*)\|/gu)].map(match => match[1]!.length > 0 && match[1]!.length % 2 === 0))
  }
  if (!spans.some(span => span.includes(true))) return html
  let at = 0
  return html.replace(/<table>[\s\S]*?<\/table>/gu, table => table.replace(/<code>([\s\S]*?)<\/code>/gu, (whole, body: string) => {
    const repairs = spans[at++] ?? []
    if (!repairs.includes(true)) return whole
    let pipe = 0
    const fixed = body.replace(/\|/gu, () => (repairs[pipe++] ? '\\|' : '|'))
    return `<code>${fixed}</code>`
  }))
}

function safeKey(input: string, serial: number): string {
  let key = `carvepipe${serial}x`
  while (input.includes(key)) key += 'x'
  return key
}

function labelKey(raw: string): string {
  return raw.replace(/[\t\n\r ]+/gu, ' ').replace(/^ | $/gu, '').toLowerCase().toUpperCase()
}

function mapped(def: Label, state: State, input: string): string {
  const known = state.assigned.get(def.start)
  if (known !== undefined) return known
  const key = safeKey(input, state.serial++)
  state.assigned.set(def.start, key)
  state.edits.push({ start: def.start, end: def.end, text: key })
  return key
}

function editReferences(content: Label, defs: Label[], state: State, input: string, spans: [number, number][]): void {
  if (!content.raw.includes('][')) return
  for (const match of content.raw.matchAll(/\]\[([^\]\n]*\\\|[^\]\n]*)\]/gu)) {
    if (inSpan(spans, content.start + match.index!)) continue
    const raw = match[1]!
    const decoded = raw.replaceAll('\\|', '|')
    const matching = defs.find(def => labelKey(def.raw) === labelKey(decoded))
    const start = content.start + match.index! + 1
    if (matching !== undefined) {
      state.edits.push({ start: start + 1, end: start + 1 + raw.length, text: mapped(matching, state, input) })
    } else if (defs.some(def => labelKey(def.raw) === labelKey(raw))) {
      state.edits.push({ start, end: start, text: '\\' })
    }
  }
}

function editFootnotes(content: Label, defs: Label[], state: State, input: string, spans: [number, number][]): void {
  if (!content.raw.includes('[^')) return
  for (const match of content.raw.matchAll(/\[\^([^\]\n]*\\\|[^\]\n]*)\]/gu)) {
    if (inSpan(spans, content.start + match.index!)) continue
    const raw = match[1]!
    const decoded = raw.replaceAll('\\|', '|')
    const matching = defs.find(def => labelKey(def.raw) === labelKey(decoded))
      ?? defs.find(def => labelKey(def.raw) === labelKey(raw))
    const start = content.start + match.index!
    if (matching !== undefined) {
      const key = mapped(matching, state, input)
      state.edits.push({ start: start + 2, end: start + 2 + raw.length, text: key })
      state.footnotes.set(key, matching.raw.includes('\\|') ? matching.raw : encodeURIComponent(decoded))
    } else if (defs.some(def => labelKey(def.raw) === labelKey(raw))) {
      state.edits.push({ start, end: start, text: '\\' })
    }
  }
}

function renamed(defs: Label[], state: State): Map<string, string> {
  const keys = new Map<string, string>()
  for (const def of defs) {
    const key = state.assigned.get(def.start)
    const normalized = labelKey(def.raw)
    if (key !== undefined && !keys.has(normalized)) keys.set(normalized, key)
  }
  return keys
}

function codeSpans(text: string): [number, number][] {
  const spans: [number, number][] = []
  for (let at = 0; at < text.length;) {
    if (text[at] !== '`' || isEscaped(text, at)) { at++; continue }
    let end = at + 1
    while (text[end] === '`') end++
    const run = text.slice(at, end)
    let close = text.indexOf(run, end)
    while (close >= 0 && (text[close - 1] === '`' || text[close + run.length] === '`')) {
      close = text.indexOf(run, close + run.length)
    }
    if (close < 0) { at = end; continue }
    spans.push([at, close + run.length])
    at = close + run.length
  }
  return spans
}

/** Where a code span can stand: one cell of a row, or the lines between two blank, code, raw or row lines. */
function codeSegments(lines: Line[], rows: ReadonlySet<number>): [number, number][] {
  const segments: [number, number][] = []
  let start = 0
  for (const line of lines) {
    const row = rows.has(line.start)
    if (!row && !line.code && !line.raw && tableLine(line.text) !== '') continue
    segments.push([start, line.start])
    start = line.start
    for (let at = 0; row && at < line.text.length; at++) {
      if (line.text[at] !== '|' || isEscaped(line.text, at)) continue
      segments.push([start, line.start + at])
      start = line.start + at + 1
    }
    segments.push([start, line.start + line.text.length])
    start = line.start + line.text.length
  }
  segments.push([start, Number.MAX_SAFE_INTEGER])
  return segments
}

function blockCodeSpans(text: string, lines: Line[], rows: ReadonlySet<number>): [number, number][] {
  return codeSegments(lines, rows).flatMap(([start, end]) =>
    codeSpans(text.slice(start, end)).map(([from, to]): [number, number] => [start + from, start + to]))
}

function htmlEnd(text: string, at: number): number {
  let quote = ''
  for (let end = at + 1; end < text.length; end++) {
    const char = text[end]!
    if (quote !== '') { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '>') return end + 1
  }
  return at
}

function htmlSpans(text: string): [number, number][] {
  const spans: [number, number][] = []
  for (let at = 0; at < text.length; at++) {
    if (text.startsWith('<!--', at)) {
      const close = text.indexOf('-->', at + 4)
      const end = close < 0 ? text.length : close + 3
      spans.push([at, end])
      at = end - 1
      continue
    }
    if (text[at] !== '<' || !/^\/?[a-z]/iu.test(text.slice(at + 1, at + 3))) continue
    const end = htmlEnd(text, at)
    if (end === at) continue
    spans.push([at, end])
    at = end - 1
  }
  return spans
}

function linkDestinationEnd(text: string, at: number): number {
  let depth = 1
  for (let end = at + 2; end < text.length; end++) {
    if (isEscaped(text, end)) continue
    if (text[end] === '(') depth++
    if (text[end] === ')' && --depth === 0) return end + 1
  }
  return at
}

function linkDestinationSpans(text: string): [number, number][] {
  const spans: [number, number][] = []
  for (let at = 0; at < text.length - 1; at++) {
    if (text[at] !== ']' || text[at + 1] !== '(' || isEscaped(text, at)) continue
    const end = linkDestinationEnd(text, at)
    if (end === at) continue
    spans.push([at + 1, end])
    at = end - 1
  }
  return spans
}

function maskedSpans(input: string, lines: Line[], rows: ReadonlySet<number>): [number, number][] {
  if (!input.includes('<') && !input.includes('`') && !input.includes('](')) return []
  const masked = maskedCodeSource(input, lines)
  const html = masked.includes('<') ? htmlSpans(masked) : []
  const chars = masked.split('')
  for (const [start, end] of html) chars.fill(' ', start, end)
  const code = input.includes('`') ? blockCodeSpans(chars.join(''), lines, rows) : []
  for (const [start, end] of code) chars.fill(' ', start, end)
  const destinations = input.includes('](') ? linkDestinationSpans(chars.join('')) : []
  return [...html, ...code, ...destinations]
}

function maskedCodeSource(input: string, lines: Line[]): string {
  const parts: string[] = []
  let cursor = 0
  for (const line of lines) {
    parts.push(input.slice(cursor, line.start))
    parts.push(line.code || line.raw ? ' '.repeat(line.text.length) : line.text)
    cursor = line.start + line.text.length
  }
  parts.push(input.slice(cursor))
  return parts.join('')
}

function inSpan(spans: [number, number][], at: number): boolean {
  return spans.some(([start, end]) => start <= at && at < end)
}

function linkEdits(line: Line, keys: Map<string, string>, spans: [number, number][], state: State): void {
  if (keys.size === 0 || !line.text.includes('[')) return
  for (const match of line.text.matchAll(/\[([^\]\n]+)\]/gu)) {
    if (isEscaped(line.text, match.index!)) continue
    const key = keys.get(labelKey(match[1]!))
    if (key === undefined || inSpan(spans, line.start + match.index!)) continue
    const close = line.start + match.index! + match[0].length
    const next = line.text[match.index! + match[0].length]
    if (next === '(') continue
    if (next === '[' && line.text[match.index! + match[0].length + 1] !== ']') continue
    if (next === '[') state.edits.push({ start: close + 1, end: close + 1, text: key })
    else if (line.text[match.index! - 1] === ']') {
      const start = line.start + match.index! + 1
      state.edits.push({ start, end: start + match[1]!.length, text: key })
    } else state.edits.push({ start: close, end: close, text: `[${key}]` })
  }
}

function noteEdits(line: Line, keys: Map<string, string>, spans: [number, number][], state: State): void {
  if (keys.size === 0 || !line.text.includes('[^')) return
  for (const match of line.text.matchAll(/\[\^([^\]\n]+)\]/gu)) {
    if (isEscaped(line.text, match.index!)) continue
    const key = keys.get(labelKey(match[1]!))
    if (key !== undefined && !inSpan(spans, line.start + match.index!)) {
      const start = line.start + match.index! + 2
      state.edits.push({ start, end: start + match[1]!.length, text: key })
    }
  }
}

function footnoteBody(line: Line): Line | null {
  const content = tableLine(line.text)
  const prefix = /^ {0,3}\[\^[^\]\n]+\]:[ \t]*/u.exec(content)?.[0]
  if (prefix === undefined) return null
  const offset = line.text.indexOf(content) + prefix.length
  return { ...line, text: line.text.slice(offset), start: line.start + offset }
}

function outsideReferences(lines: Line[], rows: Set<number>, links: Map<string, string>, notes: Map<string, string>,
  spans: [number, number][], state: State): void {
  if (links.size + notes.size === 0) return
  for (const line of lines) {
    if (line.code || line.raw || rows.has(line.start)) continue
    const body = footnoteBody(line)
    if (body === null && /^ {0,3}\[[^\]\n]+\]:/u.test(tableLine(line.text))) continue
    linkEdits(body ?? line, links, spans, state)
    noteEdits(body ?? line, notes, spans, state)
  }
}

function appendPlainOffsets(offsets: number[], start: number, end: number): void {
  for (let at = start; at < end; at++) offsets.push(at + 1)
}

function appendEditOffsets(offsets: number[], edit: Edit): void {
  for (let at = 0; at < edit.text.length; at++)
    offsets.push(edit.start + Math.floor((at + 1) * (edit.end - edit.start) / edit.text.length))
}

function apply(input: string, edits: Edit[]): { input: string, originalOffset: (at: number) => number } {
  if (edits.length === 0) return { input, originalOffset: at => at }
  const parts: string[] = []
  const offsets = [0]
  let cursor = 0
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    if (edit.start < cursor) continue
    parts.push(input.slice(cursor, edit.start), edit.text)
    appendPlainOffsets(offsets, cursor, edit.start)
    appendEditOffsets(offsets, edit)
    cursor = edit.end
  }
  parts.push(input.slice(cursor))
  appendPlainOffsets(offsets, cursor, input.length)
  return { input: parts.join(''), originalOffset: at => offsets[Math.min(Math.max(at, 0), offsets.length - 1)] ?? input.length }
}

/** Match labels after the table cell has decoded its escaped pipes, before micromark resolves definitions. */
export function gfmTableLabels(input: string, codeLines: ReadonlySet<number>): TableLabels {
  const lines = linesOf(input, codeLines)
  const allRows = tableRows(lines)
  const rowStarts = new Set(allRows.map(line => line.start))
  const { links: linkDefs, footnotes: footDefs } = definitions(lines, rowStarts)
  if (linkDefs.length + footDefs.length === 0) return { input, footnotes: new Map(), originalOffset: at => at }
  const rows = allRows.filter(line => line.text.includes('\\|'))
  if (rows.length === 0) return { input, footnotes: new Map(), originalOffset: at => at }
  const state: State = { serial: 0, edits: [], footnotes: new Map(), assigned: new Map() }
  const spans = maskedSpans(input, lines, rowStarts)
  for (const line of rows) {
    const content = { raw: line.text, start: line.start, end: line.start + line.text.length }
    editReferences(content, linkDefs, state, input, spans)
    editFootnotes(content, footDefs, state, input, spans)
  }
  outsideReferences(lines, rowStarts, renamed(linkDefs, state), renamed(footDefs, state), spans, state)
  return { ...apply(input, state.edits), footnotes: state.footnotes }
}
