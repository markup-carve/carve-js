// Contract 2.8: fences and comment blocks.
import { change, type Context, note, type Visit } from '../context.ts'
import { type Node01 } from '../engines.ts'
import { indentOf, lineEnd, lineStart, lineText } from '../source.ts'
import { insideQuotes, lastLine } from './lines.ts'
import { commentShift } from './lists.ts'

const PERCENT = 0x25
const BACKTICK = 0x60
const TILDE = 0x7e

/** U-050: the closer of a comment block is a bare run in 0.2 (C2-B-110). */
function commentCloser(ctx: Context, visit: Visit): void {
  const node = visit.node
  const line = node.pos!.endLine
  if (node.block !== true || line === node.pos!.startLine) return
  const text = lineText(ctx.lines, line)
  const marks = text.length - insideQuotes(text).length
  const indent = marks + indentOf(text.slice(marks))
  let at = indent
  while (text.charCodeAt(at) === PERCENT) at++
  const rest = text.slice(at).trim()
  if (at - indent < 3 || rest === '') return
  const start = lineStart(ctx.lines, line)
  const message = 'text after the comment closer moved into the comment'
  // The text goes to the end of the line above, so the closer line keeps its place and its indent.
  // The new line takes the indent U-026 gives the block, or it would leave the item.
  const above = lineEnd(ctx.lines, line - 1)
  change(
    ctx,
    'U-050',
    above,
    above,
    `\n${' '.repeat(commentShift(ctx, visit))}${text.slice(0, indent)}${rest}`,
    message
  )
  change(ctx, 'U-050', start + at, lineEnd(ctx.lines, line), '', message)
}

/** U-052: in the body of a line block `%%` is text in 0.2 (C2-B-135); a braced comment renders nothing. */
function commentInLineBlock(ctx: Context, visit: Visit): void {
  const node = visit.node
  if (node.block === true || !ctx.src.startsWith('%%', node.pos!.startOffset)) return
  let inLineBlock = false
  for (let at = visit.parent; at !== null; at = at.parent) inLineBlock ||= at.node.type === 'line_block'
  if (!inLineBlock) return
  const { startOffset: start, endOffset: end } = node.pos!
  // The 0.1 inline scanner consumes separating spaces before a trailing comment.
  // A comment-only line may have a quote or item prefix, whose spaces are structural.
  const line = lineStart(ctx.lines, node.pos!.startLine)
  const prefix = ctx.src.slice(line, start)
  const trailingSpaces = / +$/u.exec(prefix)?.[0].length ?? 0
  const beforeSpaces = prefix.slice(0, prefix.length - trailingSpaces)
  const trailing = beforeSpaces.trim() !== '' && !/^[ \t]*(?:>[ \t]*)+$/u.test(beforeSpaces)
  const from = trailing ? start - trailingSpaces : start
  const content = String(node.content ?? '')
  change(
    ctx,
    'U-052',
    from,
    end,
    content === '' ? '{%%}' : `{% ${content} %}`,
    'comment line in a line block written as a braced comment'
  )
}

function runLength(text: string, at: number, code: number): number {
  let end = at
  while (text.charCodeAt(end) === code) end++
  return end - at
}

/** Length of the longest line of `content` that is a bare run of `code`. */
function longestBareRun(content: string, code: number): number {
  let longest = 0
  for (const line of content.split('\n')) {
    const text = line.trim()
    if (text !== '' && runLength(text, 0, code) === text.length) longest = Math.max(longest, text.length)
  }
  return longest
}

/** The prefix of a closer line for the fence that opens at `start`: quote marks kept, a list marker as spaces. */
function closerPrefix(ctx: Context, start: number, line: number): string {
  // U-014 and U-015 indent the opener line into its item, so the closer takes the same indent.
  const indents = ctx.findings.filter(({ edit }) => edit !== null && (edit.entry === 'U-014' || edit.entry === 'U-015')
    && edit.start === edit.end && /^ +$/u.test(edit.text)).map(({ edit }) => edit!)
  let out = ''
  for (let at = lineStart(ctx.lines, line); at <= start; at++) {
    for (const edit of indents) if (edit.start === at) out += edit.text
    if (at < start) out += ctx.src[at] === '>' || ctx.src[at] === '\t' ? ctx.src[at]! : ' '
  }
  return out
}

/**
 * U-049: 0.1 refused a closer at another indent and ran the block to the end of its container;
 * 0.2 has no column test (C2-B-109). A longer opener keeps the line in the body, and a closer is
 * added where 0.1 ended the block. When the refused run is the last line of the document, the
 * unclosed fence already ends there (C2-B-113), so only the opener changes (U-242).
 */
function indentedCloser(ctx: Context, node: Node01): void {
  const width = refusedCloserRun(ctx, node)
  if (width === 0) return
  const { startLine, startOffset: start } = node.pos!
  const run = '`'.repeat(width)
  const bodyEnd = Math.max(lastLine(node.pos!), startLine + bodyLines(node))
  const end = lineEnd(ctx.lines, bodyEnd)
  const opener: [number, number] = [start, start + runLength(ctx.src, start, BACKTICK)]
  const last = insideQuotes(lineText(ctx.lines, bodyEnd)).trim()
  if (ctx.src.slice(end).trim() === '' && last !== '' && runLength(last, 0, BACKTICK) === last.length) {
    change(ctx, 'U-242', ...opener, run, 'the opening fence was lengthened to keep the indented run as content')
    return
  }
  const message = 'fence lengthened past the closer 0.1 refused for its indent, and closed where 0.1 ended it'
  change(ctx, 'U-049', ...opener, run, message)
  change(ctx, 'U-049', end, end, '\n' + closerPrefix(ctx, start, startLine) + run, message)
}

// A first-column end belongs to the next block. Close the attached fence before
// that line moves to its parent column. U-049 supplies its own widened closer.
export function attachedFenceEnd(ctx: Context, visit: Visit, column: number, prefix: string): number {
  const node = visit.node
  const pos = node.pos!
  if (node.type !== 'code_block') return pos.endLine
  const last = lastLine(pos)
  if (last === pos.endLine || refusedCloserRun(ctx, node) > 0) return last
  if (!followingFence(visit, pos.endLine)) return pos.endLine
  const openerEnd = lineEnd(ctx.lines, pos.startLine)
  const run = ctx.src.startsWith('~~~', pos.startOffset)
    ? tildeReplacement(ctx, pos.startOffset, openerEnd, pos.endOffset)
    : /^`{3,}/u.exec(ctx.src.slice(pos.startOffset, openerEnd))?.[0]
  if (run !== undefined && pos.startLine + bodyLines(node) === last && pos.endOffset < ctx.src.length) {
    const at = lineEnd(ctx.lines, last)
    change(ctx, 'U-014', at, at, '\n' + prefix + ' '.repeat(column) + run,
      'close the attached fence before the next block of its parent')
  }
  return last
}

function followingFence(visit: Visit, line: number): boolean {
  for (let host = visit.parent; host !== null; host = host.parent) {
    const next = host.siblings[host.index + 1]
    if (next !== undefined) return next.type === 'code_block' && next.pos?.startLine === line
  }
  return false
}

/** The number of lines 0.1 kept in the body of the code block `node`, trailing blank lines included. */
function bodyLines(node: Node01): number {
  const content = node.content as string
  return content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
}

/** The opener run U-049 writes for a code block whose closer 0.1 refused for its indent, or 0. */
export function refusedCloserRun(ctx: Context, node: Node01): number {
  if (node.type !== 'code_block' || node.pos === undefined) return 0
  const { startLine, startOffset: start } = node.pos
  const endLine = lastLine(node.pos)
  const code = ctx.src.charCodeAt(start)
  const length = runLength(ctx.src, start, code)
  if (length < 3 || typeof node.content !== 'string' || code !== BACKTICK) return 0
  const text = lineText(ctx.lines, endLine)
  const last = insideQuotes(text).trim()
  // A bare run indented past the opener stays in the 0.1 body, also on the block's last line.
  const refused = startLine + bodyLines(node) >= endLine
    && text.indexOf('`') > start - lineStart(ctx.lines, startLine)
  const closed = endLine > startLine && runLength(last, 0, code) === last.length && last.length >= length && !refused
  const longest = longestBareRun(node.content, code)
  return closed || longest < length ? 0 : longest + 1
}

/** Length of the longest run of `code` anywhere in `text`. */
function longestRun(text: string, code: number): number {
  let longest = 0
  let run = 0
  for (let at = 0; at < text.length; at++) {
    run = text.charCodeAt(at) === code ? run + 1 : 0
    if (run > longest) longest = run
  }
  return longest
}

/** Whether 0.1 closed the fence `node` on its last line, and did not refuse the line for its indent and keep it in the body. */
function closedAtEnd(node: Node01): boolean {
  const { startLine, endLine } = node.pos!
  if (endLine === startLine) return false
  const content = node.content
  if (typeof content === 'string') {
    const body = content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
    return body < endLine - startLine
  }
  const rows = Array.isArray(node.rows) ? (node.rows as Node01[]) : []
  const last = rows[rows.length - 1]?.pos
  return last === undefined || last.endLine < endLine
}

function tildeReplacement(ctx: Context, start: number, openerEnd: number, end: number): string | undefined {
  if (ctx.src.slice(start, openerEnd).includes('`')) return undefined
  return '`'.repeat(Math.max(3, longestRun(ctx.src.slice(openerEnd, end), BACKTICK) + 1))
}

/**
 * U-116: 0.2 has no tilde fence (C2-B-108). The opener and the closer become a backtick run longer
 * than every backtick run in the body; an info string with a backtick has no backtick fence (C2-B-118).
 */
function tildeFence(ctx: Context, node: Node01): void {
  if (!node.pos) return
  const { startLine, endLine, startOffset: start, endOffset: end } = node.pos
  const length = runLength(ctx.src, start, TILDE)
  if (length < 3) return
  const openerEnd = lineEnd(ctx.lines, startLine)
  const run = tildeReplacement(ctx, start, openerEnd, end)
  if (run === undefined) {
    note(ctx, 'U-116', startLine, 'tilde fence left as it is: no backtick fence carries an info string with a backtick')
    return
  }
  const message = 'tilde fence written as a backtick fence'
  change(ctx, 'U-116', start, start + length, run, message)
  if (!closedAtEnd(node) || lastLine(node.pos) !== endLine) return
  const text = lineText(ctx.lines, endLine)
  const inner = insideQuotes(text)
  const closer = text.length - inner.length + indentOf(inner)
  const close = runLength(text, closer, TILDE)
  if (close < length || text.slice(closer + close).trim() !== '') return
  const at = lineStart(ctx.lines, endLine) + closer
  change(ctx, 'U-116', at, at + close, run, message)
}

/**
 * U-053: 0.1 expanded a tab after the stripped indent of a code line to spaces; 0.2 keeps the
 * bytes (C2-B-004, C2-B-007), so the spaces 0.1 rendered are written.
 */
function tabsInCode(ctx: Context, node: Node01): void {
  const { startLine, endLine } = node.pos!
  const opener = lineText(ctx.lines, startLine)
  const indent = opener.slice(0, indentOf(opener))
  if (typeof node.content !== 'string' || indent === '') return
  const body = node.content.split('\n')
  for (let index = 0; index < body.length && startLine + 1 + index < endLine; index++) {
    const line = startLine + 1 + index
    const text = lineText(ctx.lines, line)
    const lead = indentOf(body[index]!)
    const sourceLead = indentOf(text)
    const tail = text.slice(indent.length, sourceLead)
    if (!text.startsWith(indent) || !tail.includes('\t') || text.slice(sourceLead) !== body[index]!.slice(lead))
      continue
    const at = lineStart(ctx.lines, line) + indent.length
    change(
      ctx,
      'U-053',
      at,
      at + tail.length,
      ' '.repeat(lead),
      'tab after the stripped indent of a code line written as the spaces 0.1 rendered'
    )
  }
}

function titleWasDropped(node: Node01): boolean {
  if (node.type === 'admonition') return node.title === undefined
  if (node.type !== 'code_block') return false
  const keyValues = node.attrs?.keyValues as Record<string, unknown> | undefined
  return keyValues?.title === undefined
}

/** U-276 and U-277: 0.1 dropped a title whose later metadata failed its slot parse. */
function droppedFenceTitle(ctx: Context, node: Node01): void {
  if (!titleWasDropped(node)) return
  const line = node.pos!.startLine
  const source = lineText(ctx.lines, line)
  const title = source.indexOf(' "')
  const close = source.indexOf('"', title + 2)
  if (title < 0 || close <= title + 2 || !/^[ \t"]/u.test(source.slice(close + 1))) return
  const entry = node.type === 'admonition' ? 'U-276' : 'U-277'
  change(ctx, entry, lineStart(ctx.lines, line) + title, lineEnd(ctx.lines, line), '',
    'fence title dropped because the 0.1 metadata slot did not parse it')
}

export function fences(ctx: Context): void {
  for (const visit of ctx.visits) {
    const node = visit.node
    if (node.pos === undefined) continue
    if (node.type === 'comment') {
      commentCloser(ctx, visit)
      commentInLineBlock(ctx, visit)
    } else if (node.type === 'code_block') {
      indentedCloser(ctx, node)
      tabsInCode(ctx, node)
      tildeFence(ctx, node)
      droppedFenceTitle(ctx, node)
    } else if (node.type === 'admonition') {
      droppedFenceTitle(ctx, node)
    } else if (node.type === 'raw_block' || (node.type === 'table' && node.sourceFormat !== undefined)) {
      tildeFence(ctx, node)
    }
  }
}
