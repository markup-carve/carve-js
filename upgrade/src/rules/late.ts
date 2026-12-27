import { ancestor, isInside, quotesOf } from '../blocks.ts'
import { change, type Context, type Visit } from '../context.ts'
import { type Edit } from '../edits.ts'
import { type Node01 } from '../engines.ts'
import { indentOf, isBlank, lineStart, lineText } from '../source.ts'
import { quotePrefix } from './blank-lines.ts'
import { insideQuotes, quoteDepth } from './lines.ts'

const MESSAGE = 'a line comment that 0.1 ended before the end of its line is written as a braced comment'

/** The row of the host whose closer ended the 0.1 comment (U-399 to U-402), else U-432. */
function hostRow(visit: Visit): string {
  for (let up = visit.parent; up !== null; up = up.parent) {
    const type = up.node.type
    if (type === 'link' || type === 'image') return 'U-399'
    if (type === 'footnote_inline' || type === 'inline_note') return 'U-400'
    if (type === 'underline' || type === 'delete' || type === 'insert' || type === 'highlight') return 'U-401'
    if (type === 'extension' || type === 'inline_extension') return 'U-402'
    if (type === 'paragraph' || type === 'heading') break
  }
  return 'U-432'
}

/** C2-B-169 ends a comment at the cell in both versions. */
function inTable(visit: Visit): boolean {
  for (let up = visit.parent; up !== null; up = up.parent) if (up.node.type === 'table') return true
  return false
}

function escaped(src: string, at: number): boolean {
  let slashes = 0
  while (at - slashes > 0 && src[at - slashes - 1] === '\\') slashes++
  return slashes % 2 === 1
}

/**
 * C2-I-023, C2-I-024: a 0.2 line comment starts only at a line start or after whitespace and takes the
 * rest of its line. 0.1 also ended it at the closer of an open form and read it directly after an
 * opener, so those comments become braced comments (C2-I-025), which 0.2 removes in place.
 */
export function lineComments(ctx: Context): void {
  for (const visit of ctx.visits) {
    const node = visit.node
    if (node.type !== 'comment' || node.block !== false || node.pos === undefined) continue
    const found = earlyComment(ctx.src, node.pos.startOffset, node.pos.endOffset, visit)
    if (found !== null) change(ctx, hostRow(visit), found.from, node.pos.endOffset, `{%${found.text}%}`, MESSAGE)
  }
}

/** The start of the unescaped spaces and tabs before `at`. */
function spacesBefore(src: string, at: number): number {
  let lead = at
  while (lead > 0 && (src[lead - 1] === ' ' || src[lead - 1] === '\t') && !escaped(src, lead - 1)) lead--
  return lead
}

/** Where the braced comment starts and what it holds, for a line comment 0.2 reads otherwise than 0.1. */
function earlyComment(src: string, start: number, end: number, visit: Visit): { from: number; text: string } | null {
  if (src.slice(start, start + 2) !== '%%' || inTable(visit)) return null
  const lead = spacesBefore(src, start)
  const lineStart = lead === 0 || src[lead - 1] === '\n'
  if (src.charCodeAt(start + 2) === 0x25 && lineStart) return null
  const atLineEnd = end >= src.length || src[end] === '\n' || src[end] === '\r'
  if (atLineEnd && (lead < start || lineStart)) return null
  const raw = src.slice(start + 2, end)
  if (/%\}|\n|\\/u.test(raw)) return null
  // A code or math span in the text is read before the braced comment can close, so its opener is escaped.
  const text = raw.replace(/[`$]/gu, '\\$&')
  // 0.1 dropped the spaces before the comment; a braced comment keeps its neighbors, so they go too.
  return { from: lineStart ? start : lead, text }
}

const OPENING = new Set(['(', '[', '{', '=', ':', '“', '‘'])

/** Whether 0.2 opens the straight quote at `at`, read from the character before it (C2-I-104, C2-I-105). */
function opens02(src: string, at: number): boolean {
  if (src[at] === "'" && /[0-9]/u.test(src[at + 1] ?? '')) return false
  const before = src[at - 1]
  if (before === '"' || before === "'") return opens02(src, at - 1)
  return before === undefined || /\s/u.test(before) || OPENING.has(before)
}

/**
 * C2-I-104, C2-I-105: 0.2 reads a straight quote from its neighbors, and where that guess differs from
 * the quote 0.1 printed, the author types the curly character. Approximate; the self-check decides.
 */
export function typedQuotes(ctx: Context): void {
  for (const { node } of ctx.visits) {
    if (node.type !== 'smart_punctuation' || node.pos === undefined || typeof node.glyph !== 'string') continue
    const at = node.pos.startOffset
    const value = ctx.src[at]
    if ((value !== '"' && value !== "'") || node.pos.endOffset !== at + 1) continue
    const opened = String(node.kind).startsWith('left_')
    if (opened === opens02(ctx.src, at)) continue
    change(ctx, 'U-375', at, at + 1, node.glyph, 'straight quote typed as the curly quote 0.1 printed')
  }
}

/**
 * U-433: 0.1 ended a paragraph or a description term at a comment line and read the next line as a
 * new block; 0.2 skips the comment line (C2-B-137), so a blank line above it keeps the 0.1 blocks.
 */
export function commentLineBreaks(ctx: Context): void {
  for (let line = 2; line <= ctx.lines.count; line++) {
    const text = lineText(ctx.lines, line)
    const body = insideQuotes(text).trimStart()
    if (!body.startsWith('%%') || body.startsWith('%%%')) continue
    if (isBlank(insideQuotes(lineText(ctx.lines, line - 1)))) continue
    const at = lineStart(ctx.lines, line)
    change(ctx, 'U-433', at, at, quotePrefix(text, quoteDepth(text)).trimEnd() + '\n',
      'blank line written above the comment line that ended the 0.1 block')
  }
}

const EXPLICIT_MESSAGE = 'a paragraph whose delimiters 0.2 pairs otherwise is written with braced spans and escaped text'
const DELIMITER = /[*/_{}~^=+\-%`[\]!<$|"']/u

interface Planned { start: number; end: number; text: string; entry: string }

/** Escapes every delimiter character of a text node, or false when its source is not its text. */
function escapeText(src: string, node: Node01, out: Planned[]): boolean {
  const { startOffset: start, endOffset: end } = node.pos!
  if (src.slice(start, end) !== node.value) return false
  for (let at = start; at < end; at++) {
    if (DELIMITER.test(src[at]!)) out.push({ start: at, end: at, text: '\\', entry: 'U-273' })
  }
  return true
}

const UNTOUCHED = /^(code|verbatim|math|raw_inline|link|image|span|footnote_reference|symbol|smart_punctuation)$/u
/** The same, with the footnote mark by its 0.1 type. */
const KEPT = new RegExp(UNTOUCHED.source.replace('footnote_reference', 'footnote_ref'), 'u')
const BREAK = /^(soft_break|hard_break)$/u

/** The edits for one inline node, or false when it is a form the explicit spelling does not cover. */
function explicitNode(src: string, child: Node01, out: Planned[], untouched: RegExp): boolean {
  const pos = child.pos
  if (pos === undefined) return false
  if (BREAK.test(child.type)) return true
  if (child.type === 'text') return escapeText(src, child, out)
  if (bracedSpan(src, child)) return explicitEdits(src, child, out, untouched)
  const span = spanOf(src, child)
  if (span === null) return untouched.test(child.type)
  out.push({ start: pos.startOffset, end: pos.startOffset + span.width, text: span.open, entry: span.entry })
  out.push({ start: pos.endOffset - span.width, end: pos.endOffset, text: span.close, entry: span.entry })
  return explicitEdits(src, span.inner, out, untouched)
}

/** The edits that spell the inline tree under `node` explicitly: spans braced, text escaped, UNTOUCHED forms kept. */
function explicitEdits(src: string, node: Node01, out: Planned[], untouched: RegExp): boolean {
  return (node.children ?? []).every((child) => explicitNode(src, child, out, untouched))
}

/** A strong, emphasis or underline span 0.1 already read in its braced form, which 0.2 pairs the same way. */
function bracedSpan(src: string, node: Node01): boolean {
  const mark = node.type === 'strong' ? '*' : node.type === 'emphasis' ? '/' : node.type === 'underline' ? '_' : null
  const { startOffset: start, endOffset: end } = node.pos!
  return mark !== null && node.attrs === undefined && node.boldItalic !== true && end - start >= 4
    && src.startsWith(`{${mark}`, start) && src.startsWith(`${mark}}`, end - 2)
}

interface Braced { width: number; open: string; close: string; inner: Node01; entry: string }

/** A 0.1 bold italic span, slash and star outside, as nested braced spans. */
function boldItalicSpan(src: string, node: Node01, start: number, end: number): Braced | null {
  const inner = node.children?.length === 1 ? node.children[0]! : null
  if (inner?.type !== 'emphasis' || !src.startsWith('/*', start) || !src.startsWith('*/', end - 2)) return null
  return { width: 2, open: '{*{/', close: '/}*}', inner, entry: 'U-068' }
}

/** The braced spelling of a 0.1 strong, emphasis or underline span with bare delimiters, and the node that holds its content. */
function spanOf(src: string, node: Node01): Braced | null {
  const { startOffset: start, endOffset: end } = node.pos!
  if (node.attrs !== undefined) return null
  if (node.type === 'strong' && node.boldItalic === true) return boldItalicSpan(src, node, start, end)
  const mark = node.type === 'strong' ? '*' : node.type === 'emphasis' ? '/' : node.type === 'underline' ? '_' : null
  if (mark === null || end - start < 2 || src[start] !== mark || src[end - 1] !== mark) return null
  return { width: 1, open: `{${mark}`, close: `${mark}}`, inner: node, entry: 'U-273' }
}

/** A brace or backslash another rule puts at the edge of the paragraph, where a planned edit spells the same delimiter. */
function respelledEdge(edit: Edit, from: number, to: number, planned: readonly Planned[]): boolean {
  if (edit.start !== edit.end || !/^[{}\\]$/u.test(edit.text)) return false
  if (edit.start === from) return planned.some(({ start }) => start === from)
  return edit.start === to && planned.some(({ end }) => end === to)
}

/** Whether the explicit spelling of the paragraph `from` to `to` takes the place of `edit`. */
function respelled(edit: Edit, from: number, to: number, planned: readonly Planned[]): boolean {
  return edit.end > from && edit.start < to || respelledEdge(edit, from, to, planned)
}

interface Span { start: number; end: number }

interface Spelled extends Span { planned: Planned[]; kept: (edit: Edit) => boolean }

/** The index of the first of `spans` that ends at or after `at`; they are in source order and do not overlap. */
function firstEndingAt(spans: readonly Span[], at: number): number {
  let low = 0
  let high = spans.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (spans[middle]!.end < at) low = middle + 1
    else high = middle
  }
  return low
}

/** Whether one of the paragraphs `spelled` takes the place of `edit`. */
function replaced(edit: Edit, spelled: readonly Spelled[]): boolean {
  for (let at = firstEndingAt(spelled, edit.start); at < spelled.length && spelled[at]!.start <= edit.end; at++) {
    const { start, end, planned, kept } = spelled[at]!
    if (!kept(edit) && respelled(edit, start, end, planned)) return true
  }
  return false
}

/**
 * C2-I-011, C2-I-049 to C2-I-052: a paragraph of text and plain strong, emphasis and underline spans is written with
 * braced spans and every delimiter character of its text escaped, so 0.2 pairs exactly the spans 0.1 read.
 * It replaces the edits other rules made in the paragraph, except those it keeps;
 * the self-check decides whether it is kept.
 */
function explicitParagraphs(ctx: Context, untouched: RegExp, keeps: (paragraph: Node01) => (edit: Edit) => boolean): void {
  const spelled: Spelled[] = []
  for (const { node } of ctx.visits) {
    if (node.type !== 'paragraph' || node.pos === undefined) continue
    const planned: Planned[] = []
    if (!explicitEdits(ctx.src, node, planned, untouched) || !planned.some((edit) => edit.text !== '\\')) continue
    spelled.push({ start: node.pos.startOffset, end: node.pos.endOffset, planned, kept: keeps(node) })
  }
  const inOrder = [...spelled].sort((a, b) => a.start - b.start)
  ctx.findings = ctx.findings.filter(({ edit }) => edit === null || !replaced(edit, inOrder))
  for (const { planned } of spelled) {
    for (const edit of planned) change(ctx, edit.entry, edit.start, edit.end, edit.text, EXPLICIT_MESSAGE)
  }
}

/** The explicit spelling, with the quotes of U-451 as their own rule wrote them. */
export function explicitInline(ctx: Context): void {
  explicitParagraphs(ctx, UNTOUCHED, () => (edit) => edit.entry === 'U-451')
}

/** Forms that show a backslash as written. An ordinary comment is not one: it renders nothing, and its lines can need the escape. */
const LITERAL = /^(code|verbatim|math|raw_inline|literal_inline|critic_comment)$/u

/** Whether `edit` belongs to one of `spans`: it starts inside, or replaces text from the first character on. */
function within(spans: readonly Span[], edit: Edit): boolean {
  const span = spans[firstEndingAt(spans, edit.start + 1)]
  return span !== undefined && (span.start < edit.start || span.start === edit.start && edit.end > edit.start)
}

function spansOf(nodes: readonly Node01[]): Span[] {
  return nodes.flatMap(({ pos }) => pos === undefined ? [] : [{ start: pos.startOffset, end: pos.endOffset }])
    .sort((a, b) => a.start - b.start)
}

/** The outermost forms of `paragraph` that the explicit spelling leaves as written, such as a link or a footnote mark. */
function untouchedNodes(paragraph: Node01): Node01[] {
  const found: Node01[] = []
  const stack = [...paragraph.children ?? []]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (KEPT.test(node.type)) found.push(node)
    else for (const child of node.children ?? []) stack.push(child)
  }
  return found
}

const sameEdit = (edit: Edit): string => `${edit.start} ${edit.end} ${edit.text}`

/**
 * Drops a backslash that a replacement before it already ends with, and all but one of the replacements that write
 * the same text. The lowest entry stays, as in `selectEdits`.
 */
function dropRepeated(ctx: Context): void {
  const replacements = ctx.findings.flatMap(({ edit }) => edit !== null && edit.end > edit.start ? [edit] : [])
  const escaped = new Set(replacements.flatMap(({ text, end }) => text.endsWith('\\') ? [end] : []))
  const first = new Map<string, Edit>()
  for (const edit of replacements) {
    const other = first.get(sameEdit(edit))
    if (other === undefined || edit.entry < other.entry) first.set(sameEdit(edit), edit)
  }
  ctx.findings = ctx.findings.filter(({ edit }) => {
    if (edit === null) return true
    if (edit.start === edit.end) return edit.text !== '\\' || !escaped.has(edit.start)
    return first.get(sameEdit(edit)) === edit
  })
}

/**
 * carve-js#6965: the last attempt at the explicit spelling. It also takes a paragraph with a footnote mark, and keeps
 * what it does not write itself: the list marks of U-103, and the edits inside the forms it leaves as written.
 */
export function explicitInlineAround(ctx: Context): void {
  const literals = spansOf(ctx.visits.flatMap(({ node }) => LITERAL.test(node.type) ? [node] : []))
  ctx.findings = ctx.findings.filter(({ edit }) => edit?.entry !== 'U-103' || !within(literals, edit))
  explicitParagraphs(ctx, KEPT, (paragraph) => {
    const spans = spansOf(untouchedNodes(paragraph))
    return (edit) => edit.entry === 'U-451' || edit.entry === 'U-103' || within(spans, edit)
  })
  dropRepeated(ctx)
}

function columnOf(ctx: Context, visit: Visit): number {
  const { startLine, startOffset } = visit.node.pos!
  return startOffset - lineStart(ctx.lines, startLine)
}

/** The outermost description list that holds `above` and not `below`. */
function leftList(above: Visit, below: Visit): Visit | null {
  let found: Visit | null = null
  for (let at = ancestor(above, 'definition_list'); at !== null; at = ancestor(at, 'definition_list')) {
    if (!isInside(below, at)) found = at
  }
  return found
}

/** The outermost block of `below` that starts on `line` and does not hold `above`. */
function movedBlock(below: Visit, above: Visit, line: number): Visit {
  let block = below
  while (block.parent !== null && block.parent.node.pos?.startLine === line && !isInside(above, block.parent)
    && block.parent.node.type !== 'definition_list') block = block.parent
  return block
}

/** The repairs also read a quote that stands inside the description list `below` leaves. */
function quotesInList(ctx: Context, above: Visit, below: Visit): boolean {
  const left = ctx.repairs === true ? leftList(above, below) : null
  return left !== null && quotesOf(above).every((quote) => isInside(quote, left)) && quotesOf(below).length === 0
}

/** The line above `line`; the repairs also read a block after blank lines, which 0.2 keeps in the description too. */
function lineAbove(ctx: Context, line: number): number {
  let up = line - 1
  if (ctx.repairs === true) while (up > 1 && isBlank(lineText(ctx.lines, up))) up--
  return up
}

/** The block that starts on `line` and how far it moves left, when 0.1 ended a description above it. */
function leftOfDescription(ctx: Context, line: number): { block: Visit; shift: number } | null {
  const below = ctx.blocks.leaf[line]
  if (below == null || below.node.pos!.startLine !== line) return null
  const above = ctx.blocks.leaf[lineAbove(ctx, line)]
  if (above == null || below == null || below === above || below.node.pos!.startLine !== line) return null
  const left = quotesOf(above).length > 0 && !quotesInList(ctx, above, below) ? null : leftList(above, below)
  if (left === null) return null
  const owner = below.parent?.node.type === 'definition_list' ? below.parent : left
  const shift = indentOf(lineText(ctx.lines, line)) - columnOf(ctx, owner)
  const block = movedBlock(below, above, line)
  // U-204 writes a fence at this column into the description on purpose, so a second run must keep it there.
  return shift > 0 && block.node.type !== 'code_block' ? { block, shift } : null
}

/** The lines from `line` through `last` that are not blank, or none when one of them is indented less than `shift`. */
function shiftedLines(ctx: Context, line: number, last: number, shift: number): number[] {
  const lines: number[] = []
  for (let at = line; at <= last; at++) {
    const text = lineText(ctx.lines, at)
    if (isBlank(text)) continue
    if (!text.startsWith(' '.repeat(shift))) return []
    lines.push(at)
  }
  return lines
}

/**
 * U-435, C2-B-067, C2-B-076: a block indented past a description mark stays in the description in 0.2.
 * Where 0.1 ended the description above it, the block moves to the column of the list that holds it.
 */
export function descriptionColumns(ctx: Context): void {
  for (let line = 2; line <= ctx.lines.count; line++) {
    const found = leftOfDescription(ctx, line)
    if (found === null) continue
    const last = found.block.node.pos!.endLine
    const moved = shiftedLines(ctx, line, last, found.shift)
    for (const at of moved) {
      const start = lineStart(ctx.lines, at)
      change(ctx, 'U-435', start, start + found.shift, '', 'block moved out of the description that 0.1 ended above it')
    }
    if (moved.length > 0) line = last
  }
}

/** The column of the first block of `item` that starts on a line below its marker, or null. */
function bodyColumn(ctx: Context, item: Visit): number | null {
  const marker = item.node.pos!.startLine
  for (const child of (item.node.children ?? []) as Node01[]) {
    if (child.pos === undefined) continue
    if (child.pos.startLine > marker) return child.pos.startOffset - lineStart(ctx.lines, child.pos.startLine)
  }
  return null
}

/**
 * U-436, C2-B-012, C2-B-025: only an open paragraph takes lazy lines in 0.2. A line that 0.1 read into a
 * list item left of the item's column is indented to that column, so the item owns it without one.
 */
export function itemColumns(ctx: Context): void {
  for (const visit of ctx.visits) {
    if (visit.node.type !== 'list_item' || visit.node.pos === undefined || quotesOf(visit).length > 0) continue
    const column = bodyColumn(ctx, visit)
    if (column === null || column === 0) continue
    const { startLine, endLine } = visit.node.pos
    for (let line = startLine + 1; line <= endLine; line++) {
      const text = lineText(ctx.lines, line)
      const indent = indentOf(text)
      if (isBlank(text) || indent >= column || text.slice(0, indent).includes('\t')) continue
      if (ctx.blocks.leaf[line] == null || !isInside(ctx.blocks.leaf[line]!, visit)) continue
      const at = lineStart(ctx.lines, line)
      change(ctx, 'U-436', at, at, ' '.repeat(column - indent), 'line that 0.1 read into the list item indented to its column')
    }
  }
}

/**
 * U-437, C2-B-012, C2-B-024: a paragraph that 0.1 started directly below the text of a list item, outside
 * that item, is a lazy line of the item in 0.2, so a blank line goes above it.
 */
export function itemParagraphBreaks(ctx: Context): void {
  for (let line = 2; line <= ctx.lines.count; line++) {
    const above = ctx.blocks.leaf[line - 1]
    const below = ctx.blocks.leaf[line]
    if (above == null || below == null || above === below || below.node.pos!.startLine !== line) continue
    if (above.node.type !== 'paragraph' || below.node.type !== 'paragraph') continue
    const item = ancestor(above, 'list_item')
    if (item === null || isInside(below, item)) continue
    const shared = quotesOf(above).filter((quote) => isInside(below, quote)).length
    const text = lineText(ctx.lines, line)
    const at = lineStart(ctx.lines, line)
    change(ctx, 'U-437', at, at, quotePrefix(text, shared) + '\n', 'blank line put between the list item text and the paragraph below it')
  }
}

/**
 * U-438, C2-B-015: an ordered marker starting above 1 does not interrupt the paragraph of an open item in 0.2,
 * so a list that 0.1 nested directly below the item's text gets a blank line above it.
 */
export function nestedOrderedBreaks(ctx: Context): void {
  for (const visit of ctx.visits) {
    const node = visit.node
    if (node.type !== 'list' || node.ordered !== true || typeof node.start !== 'number' || node.start <= 1) continue
    if (visit.parent?.node.type !== 'list_item' || node.pos === undefined) continue
    const above = visit.siblings[visit.index - 1]
    const line = node.pos.startLine
    if (above?.type !== 'paragraph' || above.pos?.endLine !== line - 1) continue
    const text = lineText(ctx.lines, line)
    const at = lineStart(ctx.lines, line)
    change(ctx, 'U-438', at, at, quotePrefix(text, quotesOf(visit).length) + '\n',
      'blank line put above a nested ordered list that starts above 1')
  }
}
