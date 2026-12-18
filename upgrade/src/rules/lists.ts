// Contract 2.2: lists. `+` lines, tightness, marker columns, marker spellings and task boundaries.
import { ancestor, isContainer, isInside, quotesOf } from '../blocks.ts'
import { change, type Context, note, noteRange, type Visit } from '../context.ts'
import { type Node01, orderedLists02 } from '../engines.ts'
import { indentOf, isBlank, lineEnd, lineStart, lineText } from '../source.ts'
import { quotePrefix } from './blank-lines.ts'
import { attachedFenceEnd } from './fences.ts'
import {
  attributeLinesAbove,
  bodyOffset,
  dedentLines,
  indentLines,
  insideQuotes,
  isBlankInQuotes,
  isGap,
  quoteDepth,
  removeAttribute
} from './lines.ts'

const SPACE = 0x20

/** Offset of the marker of `item` and the offset after it, before the space. */
function markerSpan(ctx: Context, item: Node01): [number, number] {
  let start = item.pos!.startOffset
  while (ctx.src.charCodeAt(start) === SPACE || ctx.src.charCodeAt(start) === 0x09) start++
  let end = start
  while (end < ctx.src.length && ctx.src.charCodeAt(end) > SPACE) end++
  return [start, end]
}

/** Column, from 0, where the content of `item` starts: one past the space after the marker. */
function contentColumn(ctx: Context, item: Node01): number {
  const first = item.children?.[0]?.pos
  if (first !== undefined && first.startLine === item.pos!.startLine) return first.startColumn - 1
  const [, end] = markerSpan(ctx, item)
  return end + 1 - lineStart(ctx.lines, item.pos!.startLine)
}

/** The line between `from` and `to` that holds only a `+`, or 0. */
function plusLine(ctx: Context, from: number, to: number): number {
  for (let line = from; line < to; line++) {
    if (isGap(ctx, line) && insideQuotes(lineText(ctx.lines, line)).trim() === '+') return line
  }
  return 0
}

/** U-014, U-015: a `+` line is text in 0.2 (C2-B-059); a blank line and the body's indent attach the block. */
function plusInBody(ctx: Context, column: number, visit: Visit, line: number): void {
  const child = visit.node
  const id = child.type === 'paragraph' ? 'U-015' : 'U-014'
  const message = '+ line replaced by a blank line, the block indented into its item'
  const text = lineText(ctx.lines, line)
  const keep = quotePrefix(text, quotesOfLine(text))
  change(ctx, id, lineStart(ctx.lines, line) + keep.length, lineEnd(ctx.lines, line), '', message)
  const first = child.pos!.startLine
  // The block is measured after the quote marks of the quotes its host stands in.
  const depth = quotesOf(visit).length
  indentLines(
    ctx,
    id,
    first,
    attachedFenceEnd(ctx, visit, column, keep),
    column - bodyOffset(lineText(ctx.lines, first), depth),
    message,
    depth
  )
}

function quotesOfLine(text: string): number {
  let count = 0
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '>') count++
    else if (text[at] !== ' ') break
  }
  return count
}

/** The `>` marks at the start of `text`. */
function quoteMarks(text: string): number {
  let count = 0
  for (let rest = text.trimStart(); rest.startsWith('>'); rest = rest.slice(1).trimStart()) count++
  return count
}

/** The offset in `text` after its first `count` quote marks. */
function afterMarks(text: string, count: number): number {
  let at = 0
  for (let seen = 0; seen < count; seen++) at = text.indexOf('>', at) + 1
  return at
}

/** U-016: in a quote the `+` line becomes a marked blank line and the block takes the marks. */
/** The block starts right after the marks, or 0.2 reads it as a later block of an item there. */
function closeUpMarks(ctx: Context, line: number, depth: number, message: string): void {
  const text = lineText(ctx.lines, line)
  const after = afterMarks(text, depth)
  const spaces = indentOf(text.slice(after))
  const start = lineStart(ctx.lines, line)
  if (spaces > 1) change(ctx, 'U-016', start + after + 1, start + after + spaces, '', message)
}

function plusInQuote(ctx: Context, quote: Visit, child: Node01, line: number): void {
  const message = '+ line replaced by a quoted blank line, the block given the quote mark'
  if (ctx.repairs === true) { plusInQuoteKeepingMarks(ctx, quote, child, line, message); return }
  const marks = '>'.repeat(quotesOf(quote).length + 1)
  change(ctx, 'U-016', lineStart(ctx.lines, line), lineEnd(ctx.lines, line), marks, message)
  for (let at = child.pos!.startLine; at <= child.pos!.endLine; at++) {
    const start = lineStart(ctx.lines, at)
    change(ctx, 'U-016', start, start, isBlank(lineText(ctx.lines, at)) ? marks : marks + ' ', message)
  }
}

/** The repairs of U-016: a line keeps the marks it has and the indent of a quote inside a body. */
function plusInQuoteKeepingMarks(ctx: Context, quote: Visit, child: Node01, line: number, message: string): void {
  const depth = quotesOf(quote).length + 1
  const marks = '>'.repeat(depth)
  // A quote inside a body keeps the body's indent on the lines it is given.
  const column = depth === 1 ? quote.node.pos!.startColumn - 1 : 0
  const indentAt = (at: number): number => Math.min(column, indentOf(lineText(ctx.lines, at)))
  change(ctx, 'U-016', lineStart(ctx.lines, line) + indentAt(line), lineEnd(ctx.lines, line), marks, message)
  for (let at = child.pos!.startLine; at <= child.pos!.endLine; at++) {
    const text = lineText(ctx.lines, at)
    // The marks of a quote that is the attached block are its own, not the host's.
    const have = Math.max(0, quoteMarks(text) - (child.type === 'block_quote' ? 1 : 0))
    const start = lineStart(ctx.lines, at)
    if (have >= depth) {
      if (at === child.pos!.startLine && have === depth) closeUpMarks(ctx, at, depth, message)
      continue
    }
    const added = '>'.repeat(depth - have)
    const from = start + (have === 0 ? indentAt(at) : 0)
    change(ctx, 'U-016', from, from, isBlank(text) ? added : added + ' ', message)
  }
}

/** The column where the blocks of the body `visit` stands in start, or -1 where a `+` attaches nothing. */
function bodyColumn(ctx: Context, visit: Visit): number {
  const parent = visit.parent!.node
  if (parent.type === 'list_item') return contentColumn(ctx, parent)
  // A description and a footnote body: the column of the block on the marker line.
  const body = parent.type === 'definition_list' || (parent === ctx.doc && visit.siblings !== ctx.doc.children)
  const first = visit.siblings[0]!.pos
  return body && first !== undefined ? first.startColumn - 1 : -1
}

function plusLines(ctx: Context, visit: Visit, used: Set<number>): void {
  const above = visit.index > 0 ? visit.siblings[visit.index - 1]!.pos : undefined
  const child = visit.node
  if (above === undefined || visit.parent === null || !isContainer(visit.parent.node)) return
  const line = plusLine(ctx, above.endLine + 1, child.pos!.startLine)
  if (line === 0) return
  if (visit.parent.node.type === 'block_quote') {
    if (visit.parent.node.fenced === true) return
    used.add(line)
    plusInQuote(ctx, visit.parent, child, line)
    return
  }
  const column = bodyColumn(ctx, visit)
  if (column < 0) return
  used.add(line)
  plusInBody(ctx, column, visit, line)
}

/** Whether the line after `line` holds something that stands outside `host`. */
function leavesHost(ctx: Context, host: Visit, line: number): boolean {
  if (line >= ctx.lines.count || isBlank(lineText(ctx.lines, line + 1))) return false
  const next = ctx.blocks.leaf[line + 1]
  if (next === null || next === undefined) {
    if (ctx.repairs !== true) return true
    // An item of the host whose first block starts below its marker line holds no leaf there.
    return !ctx.visits.some((visit) => visit.node.type === 'list_item' && visit.node.pos?.startLine === line + 1
      && isInside(visit, host))
  }
  // A marker at an open list's column ends the paragraph by itself (C2-B-015).
  const item = ancestor(next, 'list_item')
  return !isInside(next, host) && (item === null || item.node.pos!.startLine !== line + 1)
}

/**
 * The `+` of a host that 0.1 left empty goes: an item keeps an empty braced comment, because a
 * marker needs content (C2-B-061) and the comment renders nothing (C2-I-025). What follows
 * outside the host gets a blank line, or it would be a lazy line of the host in 0.2.
 */
function emptyFirst(ctx: Context, host: Visit, from: number, text: string): void {
  const line = host.node.pos!.startLine
  const message = '+ of a first block that attaches nothing removed, 0.1 left the container empty'
  change(ctx, 'U-017', from, lineEnd(ctx.lines, line), text, message)
  const outer = host.node.type === 'list_item' ? host.parent! : host
  if (!leavesHost(ctx, outer, line)) return
  // Below an item in a quote the blank line keeps the marks the next line holds, or it ends those quotes.
  // An empty quote leaves its quoted blank line to U-125.
  const next = lineText(ctx.lines, line + 1)
  const marks = host.node.type === 'list_item' ? quotePrefix(next, Math.min(quoteDepth(next), quotesOf(host).length)) : ''
  change(ctx, 'U-017', lineStart(ctx.lines, line + 1), lineStart(ctx.lines, line + 1), `${marks}\n`, message)
}

/** Move a flush-left caption and its continuation together, preserving their relative indentation. */
function indentQuoteCaption(ctx: Context, figure: Node01, column: number): void {
  const pos = figure.pos!
  const first = pos.startLine + 1
  const missing = column - indentOf(lineText(ctx.lines, first))
  indentLines(ctx, 'U-017', first, lastLine(pos), missing, 'quote caption moved to the item content column')
}

/** C2-B-244: moving a whole column-zero quote leaves no continuation lines to reindent. Its caption stays in the item. */
function singleLineQuote(first: Node01): boolean {
  const quote = first.type === 'figure' ? first.target : first
  if (typeof quote === 'string') return false
  return quote?.type === 'block_quote' && quote.pos?.startColumn === 1 && quote.pos.startLine === quote.pos.endLine
}

/**
 * U-017: an item may start with any block on its marker line (C2-B-057), so the `+` after the
 * marker goes. A paragraph joins from any column, a single-line quote also from column zero. Other blocks join from the
 * content column, where its later lines already stand.
 */
function plusFirst(ctx: Context, visit: Visit): void {
  const item = visit.node
  const [, markerEnd] = markerSpan(ctx, item)
  const line = item.pos!.startLine
  const end = lineEnd(ctx.lines, line)
  if (ctx.src.slice(markerEnd, end).trim() !== '+') return
  const first = item.children?.[0]
  if (first === undefined) {
    emptyFirst(ctx, visit, end - 1, '{%%}')
    return
  }
  if (first.pos === undefined || first.pos.startLine !== line + 1) return
  const column = markerEnd + 1 - lineStart(ctx.lines, line)
  if (first.type !== 'paragraph' && first.pos.startColumn - 1 !== column) {
    if (!singleLineQuote(first)) return
    if (first.type === 'figure') indentQuoteCaption(ctx, first, column)
  }
  change(
    ctx,
    'U-017',
    markerEnd + 1,
    first.pos.startOffset,
    '',
    '+ after the marker removed, the block moved to the marker line'
  )
}

/** U-017 in a quote: a `+` after the quote mark attached the first block of the quote. */
function plusFirstInQuote(ctx: Context, visit: Visit): void {
  const quote = visit.node
  const line = quote.pos!.startLine
  const text = lineText(ctx.lines, line)
  const inner = insideQuotes(text)
  if (quote.fenced === true || inner.trim() !== '+' || inner.length === text.length) return
  const plus = lineStart(ctx.lines, line) + text.lastIndexOf('+')
  const first = quote.children?.[0]
  if (first === undefined) {
    emptyFirst(ctx, visit, lineStart(ctx.lines, line) + text.lastIndexOf('>') + 1, '')
    return
  }
  if (first.pos === undefined || first.pos.startLine !== line + 1 || first.type !== 'paragraph') return
  change(
    ctx,
    'U-017',
    plus,
    first.pos.startOffset,
    '',
    '+ after the quote mark removed, the paragraph moved to the line of the mark'
  )
}

function itemsOf(list: Node01): Node01[] {
  return (list.items ?? []).filter((item) => item.pos !== undefined)
}

function blankBetween(ctx: Context, items: Node01[]): boolean {
  for (let index = 1; index < items.length; index++) {
    const line = items[index]!.pos!.startLine - 1
    if (isBlankInQuotes(lineText(ctx.lines, line))) return true
  }
  return false
}

/** The attribute line above `list` that holds the key `loose`, or 0. */
function looseLine(ctx: Context, list: Node01): number {
  for (const line of attributeLinesAbove(ctx, list.pos!.startLine)) {
    const text = lineText(ctx.lines, line)
    if (text.includes('{loose}') || text.includes('{loose ') || text.includes(' loose}') || text.includes(' loose '))
      return line
  }
  return 0
}

/**
 * U-018, U-020, U-021: in 0.2 a list is loose only when a blank line stands between two of its
 * items (C2-B-062), and the key `loose` does nothing (C2-B-066).
 */
function tightness(ctx: Context, visit: Visit): void {
  const list = visit.node
  const items = itemsOf(list)
  if (list.tight !== false || items.length === 0) return
  const keyLine = looseLine(ctx, list)
  if (items.length === 1) {
    note(
      ctx,
      'U-021',
      list.pos!.startLine,
      'a loose list with one item is tight in 0.2, its first paragraph loses the paragraph element'
    )
    // The key stays an attribute of the list in 0.2 (C2-B-066) and would be written as `loose=""`.
    if (keyLine > 0)
      removeAttribute(
        ctx,
        'U-020',
        keyLine,
        (token) => token === 'loose',
        'key loose removed, it does nothing in 0.2 and would be written as an attribute'
      )
    return
  }
  if (blankBetween(ctx, items)) return
  const id = keyLine > 0 ? 'U-020' : 'U-018'
  const message = 'blank line put between two items, which is what makes a list loose in 0.2'
  if (keyLine > 0) removeAttribute(ctx, id, keyLine, (token) => token === 'loose', message)
  const blank = quotePrefix(lineText(ctx.lines, items[1]!.pos!.startLine), quotesOf(visit).length) + '\n'
  for (let index = 1; index < items.length; index++) {
    const at = lineStart(ctx.lines, items[index]!.pos!.startLine)
    change(ctx, id, at, at, blank, message)
    if (id === 'U-018') break
  }
}

function isTask(item: Node01): boolean {
  return item.checked !== undefined || item.taskState !== undefined
}

const BOUNDARY_BLANKS = 3

/**
 * U-117: 0.1 never put a boxed and a plain item in one list, 0.2 does (C2-B-049), so two such
 * lists that 0.1 kept apart get the three blank lines that keep them apart in 0.2 (C2-B-053).
 */
function taskBoundary(ctx: Context, visit: Visit): void {
  const list = visit.node
  const above = visit.index > 0 ? visit.siblings[visit.index - 1] : undefined
  if (
    list.ordered === true ||
    above === undefined ||
    above.type !== 'list' ||
    above.ordered === true ||
    above.pos === undefined
  )
    return
  const last = itemsOf(above).at(-1)
  const first = itemsOf(list)[0]
  if (last === undefined || first === undefined || isTask(last) === isTask(first)) return
  if (ctx.src[markerSpan(ctx, last)[0]] !== ctx.src[markerSpan(ctx, first)[0]]) return
  let blanks = 0
  for (let line = above.pos.endLine + 1; line < list.pos!.startLine; line++) {
    if (!isBlankInQuotes(lineText(ctx.lines, line))) return
    blanks++
  }
  if (blanks >= BOUNDARY_BLANKS) return
  const blank = quotePrefix(lineText(ctx.lines, list.pos!.startLine), quotesOf(visit).length) + '\n'
  const at = lineStart(ctx.lines, list.pos!.startLine)
  change(
    ctx,
    'U-117',
    at,
    at,
    blank.repeat(BOUNDARY_BLANKS - blanks),
    'blank lines put between a list of task items and a list of plain items, which 0.2 would join'
  )
}

function markerColumn(ctx: Context, item: Node01): number {
  return indentOf(lineText(ctx.lines, item.pos!.startLine))
}

/** The list that ends above `visit` with only blank lines between, when both stand in the same container. */
function listAbove(ctx: Context, visit: Visit): Node01 | null {
  const above = visit.index > 0 ? visit.siblings[visit.index - 1] : undefined
  if (above === undefined || above.type !== 'list' || above.pos === undefined) return null
  for (let line = above.pos.endLine + 1; line < visit.node.pos!.startLine; line++) {
    if (!isBlank(lineText(ctx.lines, line))) return null
  }
  return above
}

/** A list of a description body whose item lines hold only spaces before the marker, so its columns are its own. */
function indentedDescriptionList(ctx: Context, visit: Visit, items: Node01[]): boolean {
  if (visit.parent!.node.type !== 'definition_list' || items.length < 2) return false
  return items.every((item) => {
    const text = lineText(ctx.lines, item.pos!.startLine)
    return markerSpan(ctx, item)[0] === lineStart(ctx.lines, item.pos!.startLine) + indentOf(text)
      && /^[ ]*(?:[-*+]|\d+[.)])[ \t]/u.test(text)
  })
}

/**
 * U-023: a marker right of the marker above it and short of that item's content column
 * nests in 0.2 (C2-B-015), so it moves to the column of the list. A marker at or left of the
 * marker above continues the list (C2-B-030, C2-B-054) and stays.
 */
function markerColumns(ctx: Context, visit: Visit): void {
  // A list of the document, or in a late pass one of a description body on its own lines: elsewhere the
  // columns belong to the container.
  const items = itemsOf(visit.node)
  const top = visit.parent!.node === ctx.doc && visit.siblings === ctx.doc.children
  if (!top && !(ctx.late && indentedDescriptionList(ctx, visit, items))) return
  if (items.length === 0) return
  let base = markerColumn(ctx, items[0]!)
  for (const item of items) base = Math.min(base, markerColumn(ctx, item))
  const above = listAbove(ctx, visit)
  const aboveItems = above === null ? [] : itemsOf(above)
  if (aboveItems.length > 0) base = Math.min(base, markerColumn(ctx, aboveItems[0]!))
  // The column the marker above stands at once the earlier moves are made.
  let previous = aboveItems.length > 0 ? markerColumn(ctx, aboveItems[aboveItems.length - 1]!) : Number.MAX_SAFE_INTEGER
  for (const item of items) {
    const column = markerColumn(ctx, item)
    if (column <= base || column <= previous) {
      previous = column
      continue
    }
    previous = base
    dedentLines(
      ctx,
      'U-023',
      item.pos!.startLine,
      item.pos!.endLine,
      column - base,
      'marker moved to the column of its list'
    )
  }
}

const DIGITS_MAX = 9

function attributeLineFor(ctx: Context, list: Node01, start: number): string {
  const text = lineText(ctx.lines, list.pos!.startLine)
  return `${text.slice(0, indentOf(text))}{start=${start}}\n`
}

/** U-025: an ordered marker has at most nine digits (C2-B-036); the bare dot numbers from `start`. */
function longNumber(ctx: Context, list: Node01): void {
  const items = itemsOf(list)
  if (items.length === 0 || typeof list.start !== 'number') return
  const [start, end] = markerSpan(ctx, items[0]!)
  if (end - start - 1 <= DIGITS_MAX || ctx.src[end - 1] !== '.') return
  const message = 'marker of ten or more digits respelled as a bare dot under a start attribute'
  const head = lineStart(ctx.lines, list.pos!.startLine)
  change(ctx, 'U-025', head, head, attributeLineFor(ctx, list, list.start), message)
  for (const item of items) {
    const [at, markerEnd] = markerSpan(ctx, item)
    change(ctx, 'U-025', at, markerEnd - 1, '', message)
  }
}

/**
 * The spaces U-026 puts before each line of the comment block `visit`: a `%%%` block left of its
 * item's content column, between two items, ends the list in 0.2 (C2-B-053).
 */
export function commentShift(ctx: Context, visit: Visit): number {
  const item = visit.parent
  const child = visit.node
  if (item === null || item.node.type !== 'list_item' || item.siblings[item.index + 1] === undefined) return 0
  if (child.type !== 'comment' || child.block !== true || child.pos!.startLine === item.node.pos!.startLine) return 0
  return Math.max(0, contentColumn(ctx, item.node) - indentOf(lineText(ctx.lines, child.pos!.startLine)))
}

const LETTER_STYLES: Record<string, 'alpha' | 'roman'> = { a: 'alpha', A: 'alpha', i: 'roman', I: 'roman' }
const lists02 = new WeakMap<Context, ReturnType<typeof orderedLists02>>()

/**
 * U-397, U-398, U-403, U-404: 0.2 fixes the letter style with the first marker and splits a list at a marker of the
 * other style (C2-B-042, C2-B-044), where 0.1 read one list. The split is reported at the 0.1 list.
 */
function kindSplit(ctx: Context, list: Node01): void {
  if (typeof list.olType !== 'string' || LETTER_STYLES[list.olType] === undefined) return
  let found = lists02.get(ctx)
  if (found === undefined) lists02.set(ctx, found = orderedLists02(ctx.src))
  const lines = new Set((list.items ?? []).map((item) => item.pos?.startLine))
  const parts = found.filter((part) => lines.has(part.line)).sort((a, b) => a.line - b.line)
  const first = LETTER_STYLES[parts[0]?.style ?? '']
  if (first === undefined || !parts.some((part) => LETTER_STYLES[part.style] !== undefined && LETTER_STYLES[part.style] !== first)) return
  const paren = list.delim === ')'
  const id = first === 'alpha' ? (paren ? 'U-404' : 'U-397') : (paren ? 'U-403' : 'U-398')
  noteRange(ctx, id, list.pos!.startLine, list.pos!.startOffset, list.pos!.endOffset,
    'C2-B-042 fixes the letter style with the first marker; C2-B-044 splits the list where it changes. Report the boundary for review.')
}

function listNode(ctx: Context, visit: Visit, used: Set<number>): void {
  const node = visit.node
  if (node.pos === undefined) return
  plusLines(ctx, visit, used)
  if (node.type === 'list') {
    tightness(ctx, visit)
    markerColumns(ctx, visit)
    taskBoundary(ctx, visit)
    if (node.ordered === true) {
      longNumber(ctx, node)
      kindSplit(ctx, node)
    }
  } else if (node.type === 'list_item') {
    plusFirst(ctx, visit)
  } else if (node.type === 'block_quote') {
    plusFirstInQuote(ctx, visit)
  } else if (node.type === 'comment') {
    indentLines(
      ctx,
      'U-026',
      node.pos.startLine,
      node.pos.endLine,
      commentShift(ctx, visit),
      'comment block indented into the item above'
    )
  }
}

/** A `+` line that attaches no block: 0.1 rendered nothing for it, 0.2 reads it as text (C2-B-059), so it goes. */
function danglingPlus(ctx: Context, used: Set<number>): void {
  for (let line = 1; line <= ctx.lines.count; line++) {
    if (ctx.repairs === true && quotedLastPlus(ctx, line, used)) continue
    if (used.has(line) || !isGap(ctx, line) || lineText(ctx.lines, line).trim() !== '+') continue
    if (ctx.repairs === true && endsItem(ctx, line)) continue
    change(
      ctx,
      'U-014',
      lineStart(ctx.lines, line),
      lineStart(ctx.lines, line + 1),
      '',
      '+ line that attaches no block removed, 0.1 rendered nothing for it'
    )
  }
}

/** A quoted `+` line that ends its quote attaches nothing either (C2-B-059), so it goes. */
function quotedLastPlus(ctx: Context, line: number, used: Set<number>): boolean {
  const text = lineText(ctx.lines, line)
  if (used.has(line) || !isGap(ctx, line) || text.trim() === '+' || insideQuotes(text).trim() !== '+') return false
  if (line < ctx.lines.count && !isBlank(lineText(ctx.lines, line + 1))) return false
  change(ctx, 'U-014', lineStart(ctx.lines, line), lineStart(ctx.lines, line + 1), '',
    '+ line that attaches no block removed, 0.1 rendered nothing for it')
  return true
}

/**
 * A `+` line between an item and a block 0.1 put after the list becomes a blank line, which keeps the
 * block out of the item; U-109 moves an indented block to column 0.
 */
function endsItem(ctx: Context, line: number): boolean {
  const above = ctx.blocks.leaf[line - 1]
  const below = ctx.blocks.leaf[line + 1]
  if (above == null || below == null || below.node.pos?.startLine !== line + 1) return false
  const item = ancestor(above, 'list_item')
  if (item === null || isInside(below, item)) return false
  const list = ancestor(below, 'list_item') === null ? null : outerListAt(below, line + 1)
  if (ancestor(below, 'list_item') !== null && list === null) return false
  const message = '+ line that attaches no block written as a blank line, the block after it kept after the list'
  const text = lineText(ctx.lines, line)
  const start = lineStart(ctx.lines, line)
  change(ctx, 'U-014', start + indentOf(text), lineEnd(ctx.lines, line), '', message)
  // U-109 leaves a list alone, so a list 0.1 put after the item moves to the column of the `+` here.
  if (list !== null) shiftLines(ctx, list.node.pos!.startLine, list.node.pos!.endLine, indentOf(text), message)
  return true
}

/** The outermost list that opens on `line` and holds `below`, or null. */
function outerListAt(below: Visit, line: number): Visit | null {
  let found: Visit | null = null
  for (let up = ancestor(below, 'list'); up !== null && up.node.pos?.startLine === line; up = ancestor(up, 'list')) found = up
  return found
}

/** Moves every line from `first` through `last` left to `column`, by the indent of `first`; none when one is indented less. */
function shiftLines(ctx: Context, first: number, last: number, column: number, message: string): void {
  const shift = indentOf(lineText(ctx.lines, first)) - column
  if (shift <= 0) return
  for (let at = first; at <= last; at++) {
    const text = lineText(ctx.lines, at)
    if (!isBlank(text) && indentOf(text) < shift) return
  }
  for (let at = first; at <= last; at++) {
    const text = lineText(ctx.lines, at)
    if (!isBlank(text)) change(ctx, 'U-014', lineStart(ctx.lines, at), lineStart(ctx.lines, at) + shift, '', message)
  }
}

export function lists(ctx: Context): void {
  const used = new Set<number>()
  for (const visit of ctx.visits) listNode(ctx, visit, used)
  danglingPlus(ctx, used)
}
