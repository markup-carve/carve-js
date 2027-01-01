// The inline nodes as Carve source (C2-W-069 to C2-W-080, C2-W-116). A line break of the
// content is a line feed in the string; the block that holds the content places the lines.
import {
  BRACE_CLOSE, BRACE_OPEN, BRACKET_CLOSE, CLOSE_BRACE, CODE_UNIT, endsWithCodeRun, ESCAPE_MARK, IMAGE_CODE, LINK_CLOSE,
  MARK, NESTED_NOTE, OPEN_BRACE, PADDED_CLOSE, PADDED_OPEN, QUALIFIED_SEPARATOR, REPAIR_MARKS,
} from './write-tables.ts'
import { treesEqual } from './ast-json.ts'
import {
  type AutolinkNode, childNodes, type CitationGroupNode, type CommentNode,
  type InlineExtensionNode,
  type InlineParent, isBreak,
  type MentionNode, type Node, type NodeOfType,
  type RubyNode, type TextNode,
  writtenInlines,
  withContent
} from './ast.ts'
import { snippetUseSpelling } from './snippets.ts'
import { isAsciiPunctuation, isWordCharacter } from './unicode.ts'
import { braceBlock } from './write-attributes.ts'
import { parseChunk } from './write-check.ts'
import { cellPipes, cellValue, commentValue } from './write-cell-values.ts'
import { codeSpan, codeValue, joinBlankLines, joinsNextCode } from './write-code-span.ts'
import { isCanonicalInline, ownsExtension } from './write-extension-source.ts'
import { isRawFormat } from './inline-atoms.ts'
import { imageNode } from './write-inline-image.ts'
import { BARE_CARETS } from './write-switches.ts'
import { NO_HOSTS } from './write-writable.ts'
import { containsCaretLabel, scanTextNoteClosers } from './write-check-openers.ts'
import { escapeLeadingCaret, labelText, linkNode } from './write-inline-links.ts'
import { setBracedForm, setEscapes } from './write-link-spellings.ts'
import { caretStaysBare, startsWithCaret } from './write-pending-note.ts'
import { behindComment, braced, bracedPair, lastBeforeComments, loseAtomAttributes, paired } from './write-inline-pairing.ts'
import { textNode } from './write-inline-text.ts'
import { omittedPair } from './write-pairs.ts'
import { breakFlags, withoutLineEnds } from './write-leaf-end.ts'
import { BEHIND_OPENER, lose, loseToFallback, trimEnd, type Edge, type RepairWriter, type Writer } from './write-state.ts'


/** The content stands in a table cell: a pipe in text takes a backslash (C2-W-098). */
import { BACKSLASH, BARE_BREAKS, cellBlockParts, HELD_BREAKS, IN_CELL, SPACE, TAB } from './write-inline-flags.ts'
export { BACKSLASH, BARE_BREAKS, cellBlockParts, IN_CELL, PIPE, SPACE, TICKED_CELL } from './write-inline-flags.ts'
import { placedForm, sourceForm } from './write-source-places.ts'
export const IN_EMPHASIS = 2
export const IN_STRONG = 4
export const IN_BRACKET = 16
/** C2-W-117: a block written inside the body of a figure group, which a nested figure group cannot be. */
export const IN_FIGURE_GROUP = 32
/** C2-I-089: inside an inline footnote, where a caret pair opens nothing. */
export const IN_NOTE = 64
/** C2-W-125 case one: the list ends at the closing mark of the emphasis or strong around it, not at a nested closer. */
export const AT_PAIRED_END = 128

const LINE_FEED = 10
/** A text that holds one CR, which spaces and tabs may surround. */
const LAST_CR = /^[ \t]*\r[ \t]*$/u

/** A writer per inline node type, each of which reads a node of its own type. */
type InlineWriters = { [T in keyof NodeOfType]?: (w: Writer, node: NodeOfType[T], flags: number) => string }

export type InlineWriter = (w: Writer, node: InlineParent, flags: number) => string

/**
 * C2-W-059: a braced comment, written `{%%}` when its value is empty. C2-W-022: a value that starts with a line break
 * takes no space after `{%`, which would end the line; the reader removes that space anyway (C2-A-074).
 */
export function bracedComment(value: string): string {
  if (value === '') return '{%%}'
  return `{%${value.startsWith('\n') ? '' : ' '}${value} %}`
}

/** C2-W-077: the shortest backtick run that does not occur in `value`, with padding where the ends need it. */
export { codeSpan } from './write-code-span.ts'

/**
 * C2-W-077, C2-W-117: C2-I-016 removes a space between a backtick and the run, so a value that starts with a space and a
 * backtick or ends with a backtick and a space has no spelling; it is written unpadded on that side and reported.
 */
function spanValue(w: RepairWriter, node: Node, value: string, flags: number): string {
  const spelled = cellValue(w, node, value, flags)
  if (spelled.startsWith(PADDED_OPEN) || spelled.endsWith(PADDED_CLOSE)) lose(w, node, 'value')
  return codeSpan(spelled)
}

/** C2-W-116: an autolink is its target in angle brackets; the text of an email address is the address. */
function autolinkNode(w: RepairWriter, node: AutolinkNode, flags: number): string {
  const href = cellPipes(w, node, node.href, flags, 'href')
  const text = node.text
  if (text === undefined) return `<${href}>`
  if (node.href !== `mailto:${text}`) lose(w, node, 'text')
  return href.startsWith('mailto:') ? `<${href.slice(7)}>` : `<${href}>`
}

function mentionNode(w: RepairWriter, node: MentionNode): string {
  if (node.label !== undefined) lose(w, node, 'label')
  else if (node.kind !== 'user') lose(w, node, 'kind')
  return `@${node.target}`
}

/** Whether only blanks stand behind the last line feed of `value`. */
function endsWithLineFeed(value: string): boolean {
  let last = value.length - 1
  while (value[last] === ' ' || value[last] === '\t') last--
  return value[last] === '\n'
}

/**
 * C2-W-022, C2-W-117: a line comment. A space stands in place of each line feed (carve#8620), a value that ends with a
 * space or a tab loses it, and either loss is reported.
 */
export function lineCommentText(w: RepairWriter, node: CommentNode, value: string): string {
  return trimEnd(openLineComment(w, node, value))
}

/** The same before other content of its line, where the space that stands for a line feed at the end stays. */
function openLineComment(w: RepairWriter, node: CommentNode, value: string): string {
  const kept = trimEnd(value)
  if (kept.length !== value.length || value.includes('\n')) lose(w, node, 'value')
  const written = (endsWithLineFeed(node.value) ? value : kept).replaceAll('\n', ' ')
  return written === '' ? '%%' : `%% ${written}`
}

/** Whether the source of `node` ends with the space that stands for a line feed of a line comment. */
function endsWithFold(node: Node | undefined): boolean {
  if (node?.type === 'comment') return node.form !== 'braced' && endsWithLineFeed(node.value)
  if (node?.type === 'small_caps') return endsWithFold(node.children.at(-1))
  return node?.type === 'inline_extension' && endsWithFold((node.fallback ?? node.children).at(-1))
}

/** C2-W-059: the comment forms that inline content holds. */
function commentNode(w: RepairWriter & Pick<Writer, 'forms'>, node: CommentNode, flags: number): string {
  const value = commentValue(w, node, flags)
  // C2-W-005, C2-A-074: where a padded line reads as a block opener, the value stands glued to the marks,
  // which read the same value where it does not start or end with a space.
  const glued = (w.forms.get(node) ?? 0) > 0 && !value.startsWith(' ') && !value.endsWith(' ')
  if (node.form === 'braced') return glued ? `{%${value}%}` : bracedComment(value)
  return openLineComment(w, node, value)
}

function abbreviationNode(w: RepairWriter & Pick<Writer, 'abbreviations'>, node: NodeOfType['abbreviation']): string {
  const key = node.key
  // C2-W-117: without a definition of its key the word reads back as text.
  if (!w.abbreviations.has(key)) lose(w, node, null)
  return key
}

/** C2-A-175: ruby is each base with its annotation in parentheses. */
/** The edge that `writeInlines` left for the node being written; the content of a node with marks does not see it. */
function takeEdge(w: Pick<Writer, 'edge'>): Edge | null {
  const { edge } = w
  w.edge = null
  return edge
}

function rubyNode(w: Writer, node: RubyNode, flags: number): string {
  const edge = takeEdge(w)
  lose(w, node, null)
  markLostContent(w, node)
  const parenthesis = (): number => -1
  if (node.pairs.length > 0 && edge !== null) w.edge = { ...edge, next: parenthesis, following: parenthesis }
  let out = ''
  for (const pair of node.pairs) {
    if (out !== '') w.edge = BEHIND_OPENER
    out += `${writeInlines(w, pair.base, flags)}(${writeEnclosed(w, pair.annotation, flags)})`
  }
  return out
}

/** C2-A-175: records the pair text of the lost `node`, which takes only bracket escapes (write-check.ts). */
function markLostContent(w: Pick<Writer, 'lostContent'>, node: Node): void {
  for (const child of writtenInlines(node)) if (child.type === 'text') w.lostContent.add(child)
}

/** C2-A-175: a node with no spelling of its own is its children, or its fallback. */
function childrenOnly(w: Writer, node: Node, flags: number): string {
  const edge = takeEdge(w)
  lose(w, node, null)
  if (node.type === 'small_caps') markLostContent(w, node)
  const fallback = 'fallback' in node ? node.fallback : undefined
  w.edge = edge
  return writeInlines(w, fallback ?? childNodes(node), flags)
}

/** Whether `node` has a spelling in inline content. */
export function isInlineNode(node: Node): boolean {
  return WRITERS[node.type] !== undefined
}

function hardBreak(_w: Writer, _node: Node, flags: number): string {
  if ((flags & HELD_BREAKS) !== 0) return '\\ '
  return (flags & BARE_BREAKS) !== 0 ? '\n' : '\\\n'
}

/** C2-I-089: a caret pair in an inline footnote is text at every depth, so a note there never reads back. */
function loseInNote(w: RepairWriter, node: Node, flags: number): void {
  if ((flags & IN_NOTE) !== 0) lose(w, node, null)
}

function citationGroup(w: RepairWriter, node: CitationGroupNode): string {
  lose(w, node, null)
  return node.raw
}

/** Whether the source form of `node` reads back on its own. Its place in the output is tested with the output (C2-W-006). */
function sourceReadsBack(w: Writer, node: InlineExtensionNode, form: string): boolean {
  if (w.directSpelling) return true
  let known = w.extensionSources.get(node)
  if (known === undefined) {
    const same = ownsExtension(w, node) ? claimsBack(w, node, form) : readsAsCore(w, node, form)
    w.extensionSources.set(node, known = { canonical: same, readsBack: same })
  }
  return known.canonical
}

/** C2-X-023: without the matcher of the extension, `form` has to read as one core extension that holds every source field. */
function readsAsCore(w: Writer, node: InlineExtensionNode, form: string): boolean {
  return node.source?.title === undefined && node.source?.groupLabel === undefined && isCanonicalInline(form, w) &&
    (w.extensions.length === 0 || staysCore(w, node, form))
}

/** C2-X-049: whether no registered matcher takes `form` with the attribute block of `node`. */
function staysCore(w: Writer, node: InlineExtensionNode, form: string): boolean {
  const read = soleInline(w, `${form}${braceBlock(node)}\n`)
  return read?.type === 'inline_extension' && read.name === node.source?.name
}

function soleInline(w: Writer, source: string): Node | undefined {
  try {
    const parsed = parseChunk(w, source).children[0]
    return parsed?.type === 'paragraph' && parsed.children.length === 1 ? parsed.children[0] : undefined
  } catch { return undefined }
}

/** C2-X-049: whether the matcher gives `node` back for `form`. */
function claimsBack(w: Writer, node: InlineExtensionNode, form: string): boolean {
  const read = soleInline(w, `${form}${braceBlock(node)}\n`)
  return read !== undefined && treesEqual(node, read)
}

function inlineExtension(w: Writer, node: InlineExtensionNode, flags: number): string {
  const edge = takeEdge(w)
  if (!node.name.includes(QUALIFIED_SEPARATOR)) return `:${node.name}[${writeEnclosed(w, node.children, flags)}]`
  if (node.source?.form === 'inline') {
    const form = sourceForm(node.source)
    if (sourceReadsBack(w, node, form)) return placedForm(form, (flags & IN_CELL) !== 0)
  }
  loseToFallback(w, node)
  w.edge = edge
  return writeInlines(w, node.fallback ?? node.children, flags)
}

const WRITERS: InlineWriters = {
  text: textNode,
  soft_break: () => '\n',
  hard_break: hardBreak,
  emphasis: paired(MARK.emphasis, 1, IN_EMPHASIS),
  strong: paired(MARK.strong, 2, IN_STRONG),
  underline: braced(MARK.underline),
  strike: braced(MARK.strike),
  highlight: braced(MARK.highlight),
  superscript: braced(MARK.superscript),
  subscript: braced(MARK.subscript),
  insert: braced(MARK.insert),
  delete: braced(MARK.delete),
  critic_comment: (w, node, flags) => `{#${commentValue(w, node, flags)}#}`,
  span: (w, node, flags) => `[${writeEnclosed(w, node.children, flags)}]`,
  link: linkNode,
  image: imageNode,
  inline_footnote: (w, node, flags) => {
    loseInNote(w, node, flags)
    return `^[${writeEnclosed(w, node.children, flags | IN_NOTE)}]`
  },
  inline_extension: inlineExtension,
  footnote_ref: (w, node, flags) => {
    loseInNote(w, node, flags)
    return `[^${labelText(node.key)}]`
  },
  code: (w, node, flags) => spanValue(w, node, codeValue(w, node), flags),
  literal_inline: (w, node, flags) => `!${spanValue(w, node, node.value, flags)}`,
  math: (w, node, flags) => `${node.display ? '$$' : '$'}${spanValue(w, node, node.value, flags)}`,
  raw_inline: (w, node, flags) => {
    // C2-W-124: with another format it reads back as a code span and text, which a report at its attributes would hide.
    if ((node.attrs ?? node.lang ?? node.dir) !== undefined && !isRawFormat(node.format)) lose(w, node, null)
    return `${spanValue(w, node, node.value, flags)}{=${node.format}}`
  },
  symbol: (_w, node) => `:${node.name}:`,
  mention: mentionNode,
  snippet_use: (_w, node) => snippetUseSpelling(node.name),
  tag: (_w, node) => `#${node.name}`,
  autolink: autolinkNode,
  xref: (_w, node) => `</#${node.key}>`,
  non_breaking_space: () => '\\ ',
  smart_punctuation: (_w, node) => node.source,
  abbreviation: abbreviationNode,
  // The mark of a caption number is the first bare `#` of the caption (C2-B-207).
  caption_number: () => '#',
  comment: commentNode,
  small_caps: childrenOnly,
  citation_group: citationGroup,
  ruby: rubyNode,
}

/** The source of `node` by the writer of its type, or null where its type has none. */
function writeOwn<T extends keyof NodeOfType>(w: Writer, type: T, node: NodeOfType[T], flags: number): string | null {
  const writer = WRITERS[type]
  return writer === undefined ? null : writer(w, node, flags)
}

export function writeInline(w: Writer, node: Node, flags: number): string {
  const out = writeOwn(w, node.type, node, flags & ~AT_PAIRED_END)
  if (out === null) return childrenOnly(w, node, flags)
  // C2-W-117: the attributes of a pair that is left out would be read at the node before it.
  if (out === '' && omittedPair(node)) return out
  // C2-I-036, C2-W-117: an atom that hosts no attribute block leaves its attributes out.
  if (node.type === 'small_caps' || node.type === 'ruby') return out
  // C2-X-049: the loss of an extension covers its attributes, which the fallback of a refused source does not take.
  if (node.type === 'inline_extension' && node.name.includes(QUALIFIED_SEPARATOR) &&
    (node.source?.form !== 'inline' || out !== placedForm(sourceForm(node.source), (flags & IN_CELL) !== 0))) return out
  if (NO_HOSTS.has(node.type)) {
    loseAtomAttributes(w, node)
    return out
  }
  // C2-W-076: the attribute block is glued to its host. C2-I-040: a span takes the block with no part.
  const block = braceBlock(node, cellBlockParts(flags))
  return node.type === 'span' && block === '' ? `${out}{}` : out + block
}

/** The source of a list of inline nodes. */
/** The end of the part that starts at `nodes[at]`: a run of code spans, or the node alone. */
function partEnd(w: RepairWriter, nodes: readonly Node[], at: number): number {
  return joinsNextCode(nodes, at) ? codeRunEnd(w, nodes, at) : at + 1
}

/** The written form of the part `nodes[at..end)`. */
function writePart(w: Writer, nodes: readonly Node[], at: number, end: number, flags: number): string {
  const node = nodes[at]!
  const ended = lineEndSpace(w, nodes, at, node, flags)
  if (ended !== null) return ended
  // C2-W-117, C2-W-124: two line endings make a blank line, so each soft break behind a break is lost.
  if (node.type === 'soft_break' && isBreak(nodes[at - 1])) lose(w, node, null)
  const part = end > at + 1 ? codeRun(w, nodes, at, end) : writeInline(w, node, flags)
  // C2-W-022: no space or tab of text stands at the end of a line. Before the backslash of a hard break it is text.
  if (nodes[at + 1]?.type === 'soft_break' && node.type === 'text') return trimEnd(part)
  return endsWithFold(node) && startsWithBreak(w, nodes, at + 1) ? trimEnd(part) : part
}

/** Whether the output of `nodes` from `start` begins with the line end of a soft break. */
function startsWithBreak(w: Writer, nodes: readonly Node[], start: number): boolean {
  for (let at = start; at < nodes.length; at++) {
    const node = nodes[at]!
    if (node.type === 'soft_break') return true
    if (node.type === 'text' && node.value === '') continue
    const inside = unmarkedContent(w, node)
    if (inside === undefined) return false
    if (startsWithBreak(w, inside, 0)) return true
    if (firstCode(w, inside, 0, false) !== NOTHING) return false
  }
  return false
}

const UNSPELLED_SPACE: TextNode = { type: 'text', value: '\u00a0' }

/** C2-W-022: a no-break space before a soft break or at the end of the content is written as U+00A0, and reported. */
function unspelledSpace(w: RepairWriter, node: Node): string {
  lose(w, node, null)
  return UNSPELLED_SPACE.value
}

/**
 * C2-W-016, C2-W-022: `nodes[at]` is a no-break space, and only a CR stands between it and the line end. The CR has no
 * spelling there, so the space ends the line.
 */
function losesLastCr(nodes: readonly Node[], at: number, flags: number): boolean {
  const cr = nodes[at + 1]
  return nodes[at]?.type === 'non_breaking_space' && cr?.type === 'text' && LAST_CR.test(cr.value) && (flags & IN_CELL) === 0
}

/** The form of `node`, which is `nodes[at]`, before a soft break when it is a no-break space that ends the line, or the CR behind one. */
function lineEndSpace(w: Writer, nodes: readonly Node[], at: number, node: Node, flags: number): string | null {
  if (nodes[at + 1]?.type === 'soft_break') {
    if (node.type === 'non_breaking_space') return unspelledSpace(w, node)
    return losesLastCr(nodes, at - 1, flags) ? lostCr(w, node) : null
  }
  return nodes[at + 2]?.type === 'soft_break' && losesLastCr(nodes, at, flags) ? unspelledSpace(w, node) : null
}

/** `nodes` as their spelling reads back: without the text of each CR that `lineEndSpace` left out. */
export function withoutLostCrs(nodes: readonly Node[], flags: number): readonly Node[] {
  const lost = (at: number): boolean => nodes[at + 1]?.type === 'soft_break' && losesLastCr(nodes, at - 1, flags)
  return nodes.some((_, at) => lost(at)) ? nodes.filter((_, at) => !lost(at)) : nodes
}

function lostCr(w: RepairWriter, node: Node): string {
  lose(w, node, 'value')
  return ''
}

/** C2-W-069: the braced form of an emphasis or strong `node` whose bare mark cannot pair where it stands. */
function markForm(w: Writer, nodes: readonly Node[], at: number, mark: string, before: number, edge: Edge | null): void {
  const node = nodes[at]!
  const nextTouchesCloser = braceBlock(node) === ''
  if (nextTouchesCloser && startsWithMark(w, nodes, at + 1, mark, edge)) setBracedForm(w, node)
  // C2-I-047, C2-I-048: behind a word character a bare mark cannot open, and before one it cannot close. That depends
  // on the neighbors as written, so each write decides it again, as for a glued mark.
  else if ((wordCode(before) || (nextTouchesCloser && startsWithWord(w, nodes, at + 1, edge))) && !w.forms.has(node)) {
    w.glued.add(node)
    setBracedForm(w, node)
  }
}

/** C2-W-069, as `markForm` decides it: what stands at `nodes[at]`, behind a bare pair of `mark`, keeps that pair from closing. */
function bracedBy(w: Writer, nodes: readonly Node[], at: number, mark: string, edge: Edge | null): boolean {
  return startsWithMark(w, nodes, at, mark, edge) || startsWithWord(w, nodes, at, edge)
}

/** Whether text that starts with `mark` stands at `nodes[at]`, with no comment before it. */
function startsWithMark(w: Writer, nodes: readonly Node[], at: number, mark: string, edge: Edge | null): boolean {
  return nextCode(w, nodes, at, edge) === mark.charCodeAt(0)
}

/** Whether the UTF-16 unit `code` is a word character; a surrogate half is not tested. */
function wordCode(code: number): boolean {
  return code >= 0 && (code < 0xd800 || code > 0xdfff) && isWordCharacter(code)
}

function startsWithWord(w: Writer, nodes: readonly Node[], at: number, edge: Edge | null): boolean {
  const code = followingCode(w, nodes, at, edge)
  return code >= 0 && isWordCharacter(code)
}

/** The nodes give no character. */
const NOTHING = -2

function nextCode(w: Writer, nodes: readonly Node[], at: number, edge: Edge | null): number {
  const code = firstCode(w, nodes, at, false)
  return code === NOTHING ? edge?.next() ?? -1 : code
}

/** The same behind braced comments, which count as nothing for a delimiter (C2-I-026). */
function followingCode(w: Writer, nodes: readonly Node[], at: number, edge: Edge | null): number {
  const code = firstCode(w, nodes, at, true)
  return code === NOTHING ? edge?.following() ?? -1 : code
}

/** The first character of the text that `nodes` from `start` give, or -1 where a mark of a node starts there. */
function firstCode(w: Writer, nodes: readonly Node[], start: number, pastComments: boolean): number {
  for (let at = start; at < nodes.length; at++) {
    const node = nodes[at]!
    const value = pastComments ? behindComment(node) ?? atomSource(node) : atomSource(node)
    if (value === '') continue
    if (value !== undefined) return value.codePointAt(0)!
    const inside = unmarkedContent(w, node)
    const code = inside === undefined ? -1 : firstCode(w, inside, 0, pastComments)
    if (code !== NOTHING) return code
  }
  return NOTHING
}

function atomSource(node: Node): string | undefined {
  return node.type === 'text' ? node.value : node.type === 'abbreviation' ? node.key : node.type === 'citation_group' ? node.raw : undefined
}

/** The nodes written in the place of `node`, where it has no marks of its own. */
function unmarkedContent(w: Writer, node: Node): readonly Node[] | undefined {
  if (node.type === 'small_caps') return node.children
  if (node.type === 'ruby') return node.pairs[0]?.base ?? []
  if (node.type !== 'inline_extension' || !node.name.includes(QUALIFIED_SEPARATOR)) return undefined
  return node.source?.form === 'inline' && sourceReadsBack(w, node, sourceForm(node.source)) ? undefined : node.fallback ?? node.children
}

const UNMARKED: ReadonlySet<string> = new Set(['small_caps', 'ruby', 'inline_extension'])

/** The character that `part`, the source of `node`, puts before the next delimiter: a braced comment leaves `before` (C2-I-026). */
function visibleLast(node: Node, part: string, last: number, before: number): number {
  const behind = behindComment(node)
  if (part === '' || behind === '') return before
  // A comment inside the value can stand last.
  if (behind !== undefined) return [...behind.slice(-2)].pop()?.codePointAt(0) ?? before
  return last === BRACE_CLOSE && UNMARKED.has(node.type) ? lastBeforeComments(part, before) : last
}

/** What stands around the content of an unmarked node that ends before `nodes[end]`. */
function edgeAround(w: Writer, nodes: readonly Node[], end: number, before: number, visible: number, edge: Edge | null): Edge {
  const inLine = before < 0 ? edge?.inLine === true : before !== LINE_FEED
  return { ...edgeBehind(w, nodes, end, edge), last: before, visible, inLine }
}

/**
 * The spelling of `nodes[at, end)` behind the character `before`. C2-W-069: a bare mark glued to the same mark
 * before it makes one run and opens nothing, so the node is braced. `visible` is that character behind braced comments.
 */
function gluedPart(w: Writer, nodes: readonly Node[], at: number, end: number, flags: number, before: number, visible: number,
  edge: Edge | null): string {
  const node = nodes[at]!
  const mark = node.type === 'emphasis' || node.type === 'strong' ? MARK[node.type] : null
  if (mark !== null) markForm(w, nodes, at, mark, visible, edge)
  else if (UNMARKED.has(node.type)) w.edge = edgeAround(w, nodes, end, before, visible, edge)
  if (w.directSpelling && mark !== null && before === mark.charCodeAt(0)) setBracedForm(w, node)
  const part = writePart(w, nodes, at, end, flags)
  if ((node.type !== 'emphasis' && node.type !== 'strong') || part === '' || part.charCodeAt(0) !== before) return part
  // The glue depends on the form of the node before, so the next write of the group decides it again (carve#6420).
  if (!w.forms.has(node)) w.glued.add(node)
  setBracedForm(w, node)
  // A braced part already opens with `{`; writing it again gives the same bytes and doubles the cost per level.
  return part.charCodeAt(0) === BRACE_OPEN ? part : writePart(w, nodes, at, end, flags)
}

/** C2-I-102: in a hard-break block a line ending alone at the start of a line is a blank line, so the break keeps its backslash. */
export function lineStartBreak(node: Node, lineStart: boolean): string | null {
  return node.type === 'hard_break' && lineStart ? '\\\n' : null
}

function braceBeforeCommentCloser(w: Pick<Writer, 'escapes' | 'linkSpellings'>, node: TextNode, comment: Node | undefined,
  after: Node | undefined, flags: number): void {
  if (comment?.type !== 'comment' || comment.form !== 'line' || after !== undefined || (flags & (IN_NOTE | IN_BRACKET)) === 0) return
  const braces = unclosedBraces(node.value, 0)
  if (braces.length === 0) return
  const escapes = w.escapes.get(node) ?? []
  setEscapes(w, node, [...new Set([...escapes, ...braces])].sort((a, b) => a - b))
}

function unclosedBraces(value: string, start: number): number[] {
  const open: { mark: string, at: number }[] = []
  for (let at = start; at + 1 < value.length; at++) {
    if (value[at] === ESCAPE_MARK && isAsciiPunctuation(value.charCodeAt(at + 1))) { at++; continue }
    if (value[at] === OPEN_BRACE && REPAIR_MARKS.includes(value[at + 1]!)) open.push({ mark: value[at + 1]!, at })
    else if (value[at + 1] === CLOSE_BRACE && open.at(-1)?.mark === value[at]) open.pop()
  }
  return open.map((entry) => entry.at)
}

function spanClosingBracket(w: Pick<Writer, 'escapes' | 'linkSpellings'>, node: TextNode, before: Node | undefined): void {
  if (before?.type !== 'strong' && before?.type !== 'emphasis') return
  if (!node.value.includes(BRACKET_CLOSE)) return
  if (!before.children.some((child) => child.type === 'text' && NESTED_NOTE.test(child.value))) return
  const closing = node.value.indexOf(BRACKET_CLOSE)
  const escapes = w.escapes.get(node) ?? []
  if (!escapes.includes(closing)) setEscapes(w, node, [...escapes, closing].sort((a, b) => a - b))
}

/** Whether a bare emphasis or strong stands at `nodes[at]`, on its own or first in nodes that have no marks. */
function startsWithBarePair(w: Writer, nodes: readonly Node[], at: number, flags: number, edge: Edge | null): boolean {
  const next = nodes[at]
  if (next === undefined) return false
  // C2-W-069: the text behind the pair can brace it (`markForm`), and a brace before a braced pair opens nothing more.
  if (next.type === 'strong') return !bracedPair(w, next, flags, 2, IN_STRONG) && !bracedBy(w, nodes, at + 1, MARK.strong, edge)
  if (next.type === 'emphasis') return !bracedPair(w, next, flags, 1, IN_EMPHASIS) && !bracedBy(w, nodes, at + 1, MARK.emphasis, edge)
  const inside = unmarkedContent(w, next)
  return inside !== undefined && startsWithBarePair(w, inside, 0, flags, edgeBehind(w, nodes, at + 1, edge))
}

/** The edge of a node with nothing known before it and `nodes` from `at` behind it. */
function edgeBehind(w: Writer, nodes: readonly Node[], at: number, edge: Edge | null): Edge {
  return { ...BEHIND_OPENER, next: () => nextCode(w, nodes, at, edge), following: () => followingCode(w, nodes, at, edge) }
}

function braceBesidePair(w: Writer, node: TextNode, nodes: readonly Node[], end: number, flags: number, edge: Edge | null): void {
  const pairedNext = startsWithBarePair(w, nodes, end, flags, edge)
  const pairedEnd = end === nodes.length && (flags & AT_PAIRED_END) !== 0
  if (!pairedNext && !pairedEnd) return
  const at = node.value.length - 1
  const escapes = w.escapes.get(node) ?? []
  if (!escapes.includes(at)) setEscapes(w, node, [...escapes, at].sort((a, b) => a - b))
}

function placeEscapes(w: Writer, nodes: readonly Node[], at: number, end: number, flags: number, afterBang: boolean,
  edge: Edge | null): TextNode | undefined {
  const node = nodes[at]!
  if (node.type === 'text') {
    const before = nodes[at - 1]
    const after = nodes[end]
    if (node.value.charCodeAt(0) === CODE_UNIT) escapeGluedBacktick(w, node, before)
    if (after?.type === 'comment') braceBeforeCommentCloser(w, node, after, nodes[end + 1], flags)
    spanClosingBracket(w, node, before)
    const last = node.value.charCodeAt(node.value.length - 1)
    if (last === BRACE_OPEN) braceBesidePair(w, node, nodes, end, flags, edge)
    if (last === BACKSLASH) return trailingBackslash(w, node, after)
  }
  // Behind an unescaped `!` the bracket reads as span text whatever the caret starts.
  if (node.type === 'span' && !afterBang && startsWithCaret(node) && !w.caseEightLinks.has(node) &&
    !caretStaysBare(w, node)) escapeLeadingCaret(w, node.children, flags)
  return undefined
}

/** Whether a soft break stands behind a line comment. The comment may end in a backslash, which is no hard break. */
function endsCellComment(nodes: readonly Node[], at: number): boolean {
  const before = nodes[at - 1]
  return nodes[at]?.type === 'soft_break' && before?.type === 'comment' && before.form === 'line'
}

function inlinePart(w: Writer, nodes: readonly Node[], at: number, end: number, flags: number,
  last: number, visible: number, lineStart: boolean, edge: Edge | null): string {
  if ((flags & IN_CELL) !== 0 && endsCellComment(nodes, at)) return ' '
  flags = breakFlags(nodes, at, flags)
  const first = (flags & HELD_BREAKS) !== 0 ? null : lineStartBreak(nodes[at]!, lineStart)
  const spaced = nodes[at]?.type === 'hard_break' && (flags & (BARE_BREAKS | HELD_BREAKS)) === BARE_BREAKS
    && (last === SPACE || last === TAB)
  const backslash = first ?? (spaced ? '\\\n' : null)
  if (backslash !== null) {
    loseAtomAttributes(w, nodes[at]!)
    return backslash
  }
  return gluedPart(w, nodes, at, end, flags, last < 0 ? edge?.last ?? -1 : last, visible, edge)
}

/** C2-L-021: the joining space before a fragment is the line break; a hard break before it already ended the line. */
function fragmentStart(out: string): string {
  const joined = out.endsWith(' ') ? out.slice(0, -1) : out
  return joined.endsWith('\n') ? joined : `${joined}\n`
}

/**
 * The same for a wrap inside a text node: in a cell its line break follows the line ending of a hard break. Two soft
 * breaks are lost each, so each is written as its own space (C2-W-067).
 */
function afterLineEnd(part: string, flags: number, last: number, nodes: readonly Node[], at: number): string {
  if ((flags & IN_CELL) === 0 || last !== 10 || part.charCodeAt(0) !== 10) return part
  return nodes[at]?.type === 'soft_break' && nodes[at - 1]?.type === 'soft_break' ? part : part.slice(1)
}

/** Add spacing only after the preceding text is complete, without slicing the accumulated output. */
function appendPrefix(out: string, prefix: string): string {
  if (prefix === ' ') return out + prefix
  return fragmentStart(prefix === '\n' ? out : out + ' ')
}

function afterImageMark(last: number, out: string): boolean {
  return last === IMAGE_CODE && out.charCodeAt(out.length - 2) !== BACKSLASH
}

function partLast(node: Node, part: string): number {
  // A plain link ends with its destination's `)`. Inspecting its complete spelling here
  // flattens the nested label string at every link depth in V8.
  return node.type === 'link' && node.key === undefined && braceBlock(node) === ''
    ? LINK_CLOSE : part.charCodeAt(part.length - 1)
}

/** A pending note affects only labels in this inline sequence. Most sequences have no caret label. */
function prepareCaretLabels(w: Writer, nodes: readonly Node[]): void {
  if (nodes.length < 2 || !nodes.some(containsCaretLabel)) return
  if (!w.switches.bareCarets) w.switches.note(BARE_CARETS)
  else if (!w.switches.tests(BARE_CARETS)) scanTextNoteClosers(w, nodes, null, false)
  else {
    const before = [...w.caseEightLinks]
    scanTextNoteClosers(w, nodes, null, false)
    if (before.length !== w.caseEightLinks.size || before.some((link) => !w.caseEightLinks.has(link))) w.switches.note(BARE_CARETS)
  }
}

/** The source of the content of a pair or a bracket. */
export function writeEnclosed(w: Writer, nodes: readonly Node[], flags: number): string {
  w.edge = BEHIND_OPENER
  return writeInlines(w, nodes, (flags & IN_CELL) === 0 ? flags : flags | HELD_BREAKS)
}

/** C2-I-023: a line comment starts at the start of a line or after whitespace, which it takes with it. */
function needsCommentSpace(node: Node, lineStart: boolean, last: number, edge: Edge | null): boolean {
  if (node.type !== 'comment' || node.form === 'braced') return false
  return !lineStart || (last < 0 && edge?.inLine === true && edge.last !== SPACE && edge.last !== TAB)
}

export function writeInlines(w: Writer, nodes: readonly Node[], flags: number): string {
  const edge = takeEdge(w)
  prepareCaretLabels(w, nodes)
  let out = ''
  // Whether `out` is empty or ends a line. Asking the string itself would flatten it once per node.
  let lineStart = true
  // The last character of `out`, kept apart for the same reason.
  let last = -1
  let visible = edge?.visible ?? -1
  let pending: TextNode | undefined
  for (let at = 0; at < nodes.length;) {
    const node = nodes[at]!
    let prefix = ''
    if (needsCommentSpace(node, lineStart, last, edge)) {
      prefix = ' '
      last = visible = SPACE
    }
    // The place in the line stays a line start: a block opener behind the blanks is one too.
    if (w.lineBlanks.size > 0) out += w.lineBlanks.get(node) ?? ''
    // C2-L-021: a fragment of a continuation row starts at this node; the joining space is the line break.
    if ((flags & IN_CELL) !== 0 && w.wrapStarts?.has(node) === true) {
      prefix += '\n'
      lineStart = true
      last = visible = 10
    }
    const end = partEnd(w, nodes, at)
    const trailing = placeEscapes(w, nodes, at, end, flags, afterImageMark(last, out), edge)
    const part = afterLineEnd(inlinePart(w, nodes, at, end, flags, last, visible, lineStart, edge), flags, last, nodes, at)
    if (pending !== undefined) out += finishBackslash(w, pending, part)
    if (prefix !== '') out = appendPrefix(out, prefix)
    pending = trailing
    out += part
    if (part !== '') last = partLast(node, part)
    visible = visibleLast(node, part, last, visible)
    lineStart = last === 10 || (lineStart && part === '')
    at = end
  }
  return out
}

/**
 * C2-W-097: a backslash that ends a text is written as two where what follows it is ASCII
 * punctuation, a space or the end of a line: the end of a list of inlines is the closing mark of
 * its node or the end of the content. The second backslash is kept as an escape of the text, so
 * the test of a parse counts it where it counts the others.
 */
function trailingBackslash(w: Writer, node: TextNode, after: Node | undefined): TextNode | undefined {
  const last = node.value.length - 1
  const escapes = w.escapes.get(node)
  if (escapes?.[escapes.length - 1] === last) return undefined
  // Either spelling ends in a backslash, so the next part sees the same left neighbor.
  if (!w.directSpelling && after !== undefined && !isBreak(after) && braceBlock(node) === '') return node
  setEscapes(w, node, [...(escapes ?? []), last])
  return undefined
}

/** Use the part we just wrote, before any comment spacing or continuation prefix. */
function finishBackslash(w: Writer, node: TextNode, part: string): string {
  const code = part.charCodeAt(0)
  if (part !== '' && code !== SPACE && !isAsciiPunctuation(code)) return ''
  setEscapes(w, node, [...(w.escapes.get(node) ?? []), node.value.length - 1])
  return '\\'
}

/**
 * C2-I-015, C2-W-125 case six: a backtick of text glued behind a code, literal-text or math span makes its closing run
 * longer, so the span would not form; the procedure takes that backslash in every case, and it is placed first.
 */
function escapeGluedBacktick(w: Pick<Writer, 'escapes' | 'linkSpellings'>, node: TextNode, before: Node | undefined): void {
  if (!endsWithCodeRun(before)) return
  const escapes = w.escapes.get(node) ?? []
  if (escapes[0] !== 0) setEscapes(w, node, [0, ...escapes])
}

/** C2-W-016, C2-W-022: how many of the last `nodes` of a leaf are the no-break space that ends its line and a CR behind it. */
function unspelledTail(nodes: readonly Node[], flags: number): number {
  if (nodes[nodes.length - 1]?.type === 'non_breaking_space') return 1
  return losesLastCr(nodes, nodes.length - 2, flags) ? 2 : 0
}

/** C2-W-151: the number of `nodes` before the blanks at their end, also in small caps, which are not written there. */
function visibleEnd(nodes: readonly Node[]): number {
  const isBlank = (node: Node): boolean =>
    node.type === 'small_caps' ? node.children.every(isBlank) : node.type === 'text' && trimEnd(node.value) === ''
  let end = nodes.length
  for (let node = nodes[end - 1]; node !== undefined && isBlank(node); node = nodes[end - 1]) end--
  return end
}

/** The content of a leaf with the U+00A0 that is written for a no-break space at its end. C2-W-097 doubles no backslash before it. */
export function withSpelledEnd(nodes: readonly Node[], flags: number): readonly Node[] {
  const written = nodes.slice(0, visibleEnd(nodes))
  const tail = unspelledTail(written, flags)
  return tail === 0 ? nodes : [...written.slice(0, -tail), UNSPELLED_SPACE]
}

/** Adds the U+00A0 of a line end to `read`: it joins the text before it. */
function pushSpelledSpace(read: Node[]): void {
  const before = read.at(-1)
  if (before?.type !== 'text' || braceBlock(before) !== '') read.push(UNSPELLED_SPACE)
  else read[read.length - 1] = { ...before, value: before.value + UNSPELLED_SPACE.value }
}

/**
 * The inline `nodes` of a leaf as they read back where each no-break space at a line end is U+00A0 and a CR behind it is
 * gone. The end of the content of an inline node, which is not `leaf`, ends no line. Adds the nodes that changed to `lost`.
 */
export function readLineEnds(nodes: readonly Node[], lost: Set<Node>, leaf = true): Node[] {
  const read: Node[] = []
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]
    if (node === undefined) break
    const cr = losesLastCr(nodes, at, 0) ? nodes[at + 1] : undefined
    const next = nodes[cr === undefined ? at + 1 : at + 2]
    if (node.type !== 'non_breaking_space' || (next === undefined ? !leaf : next.type !== 'soft_break')) {
      read.push(withContent(node, readLineEnds(childNodes(node), lost, false)))
      continue
    }
    lost.add(node)
    if (cr !== undefined) { lost.add(cr); at++ }
    pushSpelledSpace(read)
  }
  return read
}

/** The source of the content of a text leaf: no space or tab of text stands at its end (C2-W-022). */
export function writeContent(w: Writer, nodes: readonly Node[], flags: number): string {
  const last = nodes[nodes.length - 1]
  const end = visibleEnd(nodes)
  const tail = unspelledTail(nodes.slice(0, end), flags)
  if (tail > 0) {
    const out = writeInlines(w, withSpelledEnd(nodes, flags), flags)
    const [space, cr] = nodes.slice(end - tail, end)
    if (space !== undefined) lose(w, space, null)
    if (cr !== undefined) lose(w, cr, 'value')
    return out
  }
  const written = writeInlines(w, nodes, flags)
  const out = last?.type === 'text' || endsWithFold(last) ? trimEnd(written) : written
  return out.endsWith('\n') ? withoutLineEnds(nodes, out, flags) : out
}

/** C2-W-112: the end of the run of code spans that starts at `from`. Each span behind the first is reported. */
function codeRunEnd(w: RepairWriter, nodes: readonly Node[], from: number): number {
  let end = from + 1
  while (joinsNextCode(nodes, end - 1)) lose(w, nodes[end++]!, null)
  return end
}

/** C2-W-112: code spans with nothing between them have no spelling, so their content is written as one span. */
function codeRun(w: RepairWriter, nodes: readonly Node[], from: number, end: number): string {
  let value = ''
  for (let at = from; at < end; at++) {
    const node = nodes[at]
    // The spans behind the first are reported as a whole.
    if (node?.type === 'code') value += at === from ? codeValue(w, node) : node.value
  }
  // Only the last span of the run can have an attribute block, which then stands behind the run.
  return codeSpan(joinBlankLines(value)) + braceBlock(nodes[end - 1]!)
}

// Keep the narrow helper import used by existing writer tests.
export { mergeLinkEscapes } from './write-inline-links.ts'
