// The block nodes as Carve source: the layout of C2-W-017 to C2-W-034 and the canonical forms of
// C2-W-035 to C2-W-060. A block writes its lines behind `prefix`, the prefix of its containers.
import {
  BRACKET_CLOSE, CODE_FENCE_CODE, CODE_FENCE_MARK, CODE_MARK, CODE_MIN, COLON_MARK, COMMENT_CODE, COMMENT_MARK, COMMENT_MIN,
  DIV_MIN, DIV_PREFIX, ESCAPE_MARK, FRONTMATTER_CLOSE, FRONTMATTER_OPEN,
} from './write-tables.ts'
import { plainText } from './ast-text.ts'
import {
  type AdmonitionNode,
  type BlockExtensionNode,
  childNodes, type CodeBlockNode,
  type CommentNode,
  type DirectiveNode, type DivNode,
  type FrontmatterNode,
  type Node,
  type RawBlockNode
} from './ast.ts'
import { isFenceWord } from './opener.ts'
import { quoted } from './write-attributes.ts'
import { attributeLine, holdsBreak } from './write-blocks.ts'
import { sourceSpelling } from './write-extension-source.ts'
import { longestBareRun } from './write-fences.ts'
import {
  bracedComment,
  lineCommentText
} from './write-inline.ts'
import { backslash } from './write-inline-text.ts'
import { isAsciiLetter } from './unicode.ts'
import { columns, emit, emitLines, lose, type RepairWriter, type Writer } from './write-state.ts'

type FenceFacts = Pick<Writer, 'facts'>
type ColonRuns = FenceFacts & Pick<Writer, 'colonRuns' | 'directSpelling'>


export function isFenced(w: FenceFacts, node: Node): boolean {
  return w.facts?.get(node)?.fenced === true
}

/** C2-W-039: whether `node` is written with a colon run. */
export function hasColonRun(w: FenceFacts, node: Node): boolean {
  const type = node.type
  if (type === 'block_quote') return isFenced(w, node)
  return type === 'div' || type === 'admonition' || type === 'directive' || type === 'figure_group' || type === 'line_block'
}

/** The colon run of the source form of `node`, or 0 where that form has none. */
export function extensionRun(node: BlockExtensionNode, direct = false): number {
  const spelling = node.source?.form === 'div' ? sourceSpelling(node.source, direct) : null
  return spelling === null ? 0 : DIV_PREFIX.exec(spelling)![0].length
}

/** The longest colon run among the blocks below `node`, or 0. */
export function runsBelow(w: ColonRuns, node: Node): number {
  const known = w.colonRuns.get(node)
  if (known !== undefined) return known
  let longest = 0
  for (const child of childNodes(node)) {
    longest = Math.max(longest, child.type === 'block_extension' ? extensionRun(child, w.directSpelling)
      : hasColonRun(w, child) ? runsBelow(w, child) + 1 : runsBelow(w, child))
  }
  // A run has at least three colons, so the first level counts three.
  if (longest > 0 && longest < DIV_MIN) longest = DIV_MIN
  w.colonRuns.set(node, longest)
  return longest
}

/** C2-W-039: the shortest colon run of at least three that is longer than the run of every div inside. */
export function colonRun(w: ColonRuns, node: Node): string {
  return COLON_MARK.repeat(Math.max(DIV_MIN, runsBelow(w, node) + 1))
}

/**
 * C2-W-005: a fence at the end of a list, a quote or another body that a comment line follows
 * as a sibling is written without its closer. The comment line then ends the body with the fence
 * (C2-B-111, C2-B-135); behind a closed fence it would be a child of the body (C2-B-138).
 */
export function isLeftOpen(w: Pick<Writer, 'forms'>, node: Node): boolean {
  return (w.forms.get(node) ?? 0) > 0
}

/** The lines of a verbatim value. C2-W-033: a value with no final line break is written with one. */
export function valueLines(w: RepairWriter, node: CodeBlockNode | RawBlockNode | FrontmatterNode): string[] {
  const value = node.value
  if (value === '') return []
  const lines = value.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  else lose(w, node, 'value')
  return lines
}

/**
 * C2-W-040: the quoted title and the label of an opener. `title` is the title as its text, and
 * `spelled` as it stands between the quotes. A field the opener cannot hold is left out.
 */
export function openerTail(
  w: RepairWriter, node: CodeBlockNode | DivNode | AdmonitionNode | DirectiveNode, title: string | null, spelled: string,
): string {
  let out = ''
  if (title !== null && title.includes('\n')) lose(w, node, 'title')
  else if (title !== null) out += ` "${spelled}"`
  const label = node.groupLabel
  if (label === undefined) return out
  if (label.includes(BRACKET_CLOSE) || label.includes('\n')) lose(w, node, 'groupLabel')
  else out += ` [${label}]`
  return out
}

/**
 * C2-B-120: a title of the opener is text. Other inline nodes, which a supplied tree may hold, are written as their plain
 * text. C2-W-040: a title that holds a break is left out.
 */
export function codeTitle(w: RepairWriter, node: CodeBlockNode): string | null {
  const title = node.title
  if (title === undefined) return null
  if (title.some((part) => part.type !== 'text')) lose(w, node, 'title')
  if (holdsBreak(title)) return null
  return plainText(title)
}

/**
 * C2-W-037: an info string that holds a backtick has no spelling, since a backtick run with one opens
 * no fence (C2-B-118). A parse never gives one; for a supplied tree it is left out and reported.
 */
export function spellableInfo(w: RepairWriter, node: CodeBlockNode, field: string, value: string | null): string | null {
  if (value === null || !value.includes(CODE_MARK)) return value
  lose(w, node, field)
  return null
}

/**
 * C2-W-037, C2-B-117: a language outside the characters of `language_word` reads back as a shorter word and further
 * words, so it has no spelling either: a parse never gives one, and for a supplied tree it is left out and reported.
 */
export function fenceInfo(w: RepairWriter, node: CodeBlockNode | RawBlockNode): string {
  if (node.type === 'raw_block') {
    // C2-B-116: a raw block needs its format, so a format the reader would cut short is written as it is and reported.
    if (!isFenceWord(node.format, true)) lose(w, node, 'format')
    return `=${node.format}`
  }
  const syntax = node.syntax ?? ''
  if (syntax === '' || isFenceWord(syntax, false)) return syntax
  lose(w, node, 'syntax')
  return ''
}

/** How far the lead of the current line reaches past `prefix`: a task box, a label or attributes on a marker line. */
export function leadIndent(w: Pick<Writer, 'lead' | 'leadSkip'>, prefix: string): number {
  return w.lead === null ? 0 : Math.max(0, columns(w.lead) - w.leadSkip - prefix.length)
}

/**
 * C2-B-029: an opener behind a lead strips up to its indent from each line. Where a line starts with whitespace, the
 * lines and the closer stand at the opener's column (C2-W-033); otherwise at the content column (C2-W-024).
 */
export function bodyPrefix(w: Pick<Writer, 'lead' | 'leadSkip'>, prefix: string, lines: readonly string[]): string {
  const indent = leadIndent(w, prefix)
  if (indent === 0 || !lines.some((line) => line.startsWith(' ') || line.startsWith('\t'))) return prefix
  return prefix + ' '.repeat(indent)
}

// C2-B-120: the title reads escapes as a quoted attribute value does. Add
// requested punctuation escapes after quoting so they are not doubled.
export function spelledCodeTitle(w: Writer, node: CodeBlockNode, title: string): string {
  let out = ''
  let start = 0
  let base = 0
  for (const part of w.plainTitles?.get(node) ?? node.title ?? []) {
    if (part.type !== 'text') return quoted(title).slice(1, -1)
    for (const offset of w.escapes.get(part) ?? []) {
      const at = base + offset
      out += quoted(title.slice(start, at)).slice(1, -1) + backslash(w.escapeTrace, part, offset)
      start = at
    }
    base += part.value.length
  }
  return out + quoted(title.slice(start)).slice(1, -1)
}

/** C2-A-073: lint and the emitter address the same plain text across retries. */
function rememberTitle(w: Writer, node: CodeBlockNode, title: string | null): void {
  if (node.title === undefined || w.plainTitles?.has(node)) return
  if (title === null || title.includes('\n')) (w.plainTitles ??= new Map()).set(node, [])
  else if (node.title.some(part => part.type !== 'text')) {
    (w.plainTitles ??= new Map()).set(node, [{ type: 'text', value: title }])
  }
}

/** A line that opens a code block, a div or a comment block, or that closes one. A backtick behind its run makes it text. */
const FENCE_LINE = /^[ \t]*(?=`{3,}[^`]*$|:{3}|%{3})/u

/** C2-B-116, C2-B-118: whether a fence with `format` opens a raw block, if only of the first word of the format. */
function opensRaw(format: string): boolean {
  const [first = ''] = format.split('\n', 1)
  return isAsciiLetter(first.charCodeAt(0)) && !first.includes(CODE_MARK)
}

/**
 * C2-W-117: a raw block whose format opens none, as text. Each fence line takes its backslash here: a live one takes
 * in the blocks behind it, up to the next fence.
 */
function rawText(w: Writer, prefix: string, text: string): void {
  for (const line of text.split('\n')) {
    const indent = FENCE_LINE.exec(line)?.[0]
    emit(w, prefix, indent === undefined ? line : indent + ESCAPE_MARK + line.slice(indent.length))
  }
}

/** C2-W-037, C2-W-038, C2-W-040: a code block, and a raw block as the fence with `=` and its format. */
export function codeBlock(w: Writer, node: CodeBlockNode | RawBlockNode, prefix: string): void {
  attributeLine(w, node, prefix)
  const lines = valueLines(w, node)
  let info = fenceInfo(w, node)
  // The lines of a format below its first one read as lines of the block.
  const body = info.includes('\n') ? [...info.split('\n').slice(1), ...lines] : lines
  const run = CODE_FENCE_MARK.repeat(Math.max(CODE_MIN, longestBareRun(body, CODE_FENCE_CODE) + 1))
  if (node.type === 'code_block') {
    const title = spellableInfo(w, node, 'title', codeTitle(w, node))
    rememberTitle(w, node, title)
    info += openerTail(w, node, title, title === null ? '' : spelledCodeTitle(w, node, title))
  }
  if (node.type === 'raw_block' && !opensRaw(node.format)) {
    rawText(w, prefix, [run + info, ...lines, ...isLeftOpen(w, node) ? [] : [run]].join('\n'))
    return
  }
  const inner = bodyPrefix(w, prefix, lines)
  emitLines(w, prefix, '', run + info)
  for (const line of lines) emit(w, inner, line)
  if (!isLeftOpen(w, node)) emit(w, inner, run)
}

/** C2-W-059: a line comment, and a comment block with the shortest percent run its body allows. */
export function comment(w: Writer, node: CommentNode, prefix: string): void {
  const value = node.value
  attributeLine(w, node, prefix)
  if (node.form !== 'block') {
    if (node.form === 'braced' && value.includes('\n')) lose(w, node, 'value')
    emit(w, prefix, node.form === 'braced' ? bracedComment(value) : lineCommentText(w, node, value))
    return
  }
  const lines = value === '' ? [] : value.split('\n')
  const run = COMMENT_MARK.repeat(Math.max(COMMENT_MIN, longestBareRun(lines, COMMENT_CODE) + 1))
  const inner = bodyPrefix(w, prefix, lines)
  emit(w, prefix, run)
  for (const line of lines) emit(w, inner, line)
  if (!isLeftOpen(w, node)) emit(w, inner, run)
}

/** C2-W-052: the bare opener for YAML, and the format name glued to it for every other format. */
export function frontmatter(w: Writer, node: FrontmatterNode, prefix: string): void {
  // Prototype: after line 1 only a typed opener opens a metadata block, so a later block always names its format.
  const later = w.leadingFrontmatter !== node
  if (later) attributeLine(w, node as never, prefix)
  emit(w, prefix, node.format === 'yaml' && !later ? FRONTMATTER_OPEN : FRONTMATTER_OPEN + node.format)
  for (const line of valueLines(w, node)) emit(w, prefix, line)
  emit(w, prefix, FRONTMATTER_CLOSE)
}
