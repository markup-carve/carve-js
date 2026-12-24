import {
  BARE_DIV_LINE, BRACKET_CLOSE, BRACKET_OPEN, CODE_MARK, DESTINATION_ESCAPES, ESCAPE_MARK, FRONTMATTER_OPEN, HEADING_MARK,
  DEFINITION_PADDING, HEADING_MAX, ORDERED_DOT, UPPER_DOT_GAP, isBracketMark,
} from './write-tables.ts'
import { frontmatter } from './write-block-fenced.ts'
// The block nodes as Carve source: the layout of C2-W-017 to C2-W-034 and the canonical forms of
// C2-W-035 to C2-W-060. A block writes its lines behind `prefix`, the prefix of its containers.
import { treesEqual } from './ast-json.ts'
import {
  type AbbreviationDefNode, type AdmonitionNode,
  type BlockExtensionNode,
  type BlockQuoteNode, childNodes,
  cloneTree,
  type CommentNode, type DefinitionDescriptionNode, type DefinitionListNode, type DefinitionTermNode, type DirectiveNode, type DivNode,
  type FigureGroupNode, type FootnoteNode,
  forEachSlot,
  type HeadingNode, type IncludeNode,
  type Inline,
  isInlineParent,
  type LeafExtensionNode,
  type LineBlockNode, type LinkReferenceDefinitionNode, type ListItemNode, type ListNode, type Node, type NodeOfType,
  type ParagraphNode,
  type SnippetDefinitionNode,
  type SnippetUseNode,
  type TableNode,
  type TextNode,
  withoutCaption,
  writtenCaption
} from './ast.ts'
import { includeSource, unreadField } from './include.ts'
import { setStandIn, standIn } from './diagnostics.ts'
import { isUnclaimedDivName } from './extensions/claims.ts'
import { leafExtensionParts } from './lines.ts'
import { snippetUseSpelling } from './snippets.ts'
import { DIV_KINDS, HARD_BREAKS_CLASS } from './tree-tables.ts'
import { type BlockParts, braceBlock, isName, quoted, titleQuotes, withSpelledValues } from './write-attributes.ts'
import { emitAuthored, stanzaInlines } from './write-authored-content.ts'
import { escapeBacktickKind } from './write-backtick-kind.ts'
import { INDENT_TAKERS, keptByDeparture, leavesNoDirectLine, typedLine } from './write-block-departure.ts'
import { codeBlock, colonRun, comment, isFenced, leadIndent, openerTail, spelledCodeTitle } from './write-block-fenced.ts'
import { ENTRIES, hasCaption, isReadIntoContainer, isRegionMarker, writeBlocks, writeSiblings } from './write-block-sequence.ts'
import { writeCaption as caption } from './write-caption.ts'
import { parseChunk } from './write-check.ts'
import { matchingFence } from './write-fences.ts'
import { canonicalExtensionBody, ownsExtension, sameHostFields, sourceCoreEquivalent, sourceSpelling } from './write-extension-source.ts'
import { labelText } from './write-inline-links.ts'
import { loseAtomAttributes } from './write-inline-pairing.ts'
import { escapeOffsets } from './write-inline-text.ts'
import { BARE_BREAKS, IN_FIGURE_GROUP, lineCommentText, writeContent, writeInlines } from './write-inline.ts'
import { isEmptyLeaf } from './write-leaf-end.ts'
import { listMarkers } from './write-lists.ts'
import { AFTER_MARK, AS_CONTENT, AS_INLINES, AS_LINE, IN_TITLE, LINE_START, planLeaf } from './write-plan.ts'
import {
  columns, emit, emitLines, lose, loseToFallback, markLosses, notePlace, rollBackLosses, spellsInPlaceOf,
  type PlanWriter, type RepairWriter, type Writer,
} from './write-state.ts'
import { writeTable } from './write-table.ts'


/** A writer per block type, each of which reads a node of its own type. */
type BlockWriters = { [T in keyof NodeOfType]?: (w: Writer, node: NodeOfType[T], prefix: string, flags: number) => void }

/** C2-W-028: the blank lines that keep two lists of one kind apart. */
export const LIST_BOUNDARY_BLANKS = 3
export const NONE: readonly never[] = []

/** C2-W-047: the attributes of a block, as one brace block on the line above it. */
export function attributeLine(w: PlanWriter & Pick<Writer, 'prewrittenAttributes'>,
  node: Node, prefix: string, extra?: BlockParts): void {
  if (w.prewrittenAttributes === node) { w.prewrittenAttributes = null; return }
  const block = braceBlock(node, extra)
  if (block !== '') emit(w, prefix, block)
}

function textLeaf(
  w: Writer, node: ParagraphNode | HeadingNode | DefinitionTermNode, prefix: string, flags: number, mark: string, indent: string,
): void {
  // C2-W-117: a marker without content reads back as text. A paragraph has no marker and keeps its blank line.
  if (node.type === 'paragraph' ? node.children.length === 0 : isEmptyLeaf(node.children)) return lose(w, node, null)
  const above = w.lines.length
  attributeLine(w, node, prefix)
  const attributed = w.lines.length > above
  if (node.type === 'paragraph') notePlace(w, node, prefix)
  // C2-B-154: a heading behind a lead continues past its own marker, wherever the content column of the body is.
  if (node.type === 'heading') indent = ' '.repeat(leadIndent(w, prefix)) + indent
  w.lead = (w.lead ?? prefix) + mark
  const start = node.type === 'paragraph' ? LINE_START : AFTER_MARK
  const first = w.lines.length
  const authored = w.authoredLeaves.get(node)
  if (authored !== undefined) return emitAuthored(w, node, prefix, indent, authored)
  escapeBacktickKind(w, node.children)
  const content = planLeaf(w, node.children, flags, writeContent(w, node.children, flags), AS_CONTENT, start)
  w.trialSpellings?.set(node, content)
  emitLines(w, prefix, indent, content)
  if (node.type === 'paragraph' && w.topBlocks.has(node)) indentTypedOpener(w, node, first, attributed)
}

/**
 * C2-W-154: a top-level paragraph whose first line would read as a typed opener, as the smart punctuation of
 * `---yaml` does, takes no escape (C2-W-152); one space of indent leaves that line text (C2-B-232). Below a list,
 * footnote or description list that indented line would join it, unless an attribute line closes the container.
 */
function indentTypedOpener(w: Writer, node: ParagraphNode, first: number, attributed: boolean): void {
  const line = w.lines[first]
  if (line === undefined || node.children[0]?.type === 'text' || !line.startsWith(FRONTMATTER_OPEN)) return
  if (!typedLine(line)) return
  const before = w.topBlocks.get(node)
  const keep = attributed || !INDENT_TAKERS.has(before?.type ?? '') || keptByDeparture(w, node)
  // C2-B-026: directly below a container that ends in a block without lazy lines, the opener closes it and stays text.
  if (!keep && first > 0 && w.lines[first - 1] !== '' && !leavesNoDirectLine(w, before!)) return
  w.lines[first] = ` ${line}`
  // C2-W-155, C2-W-117: where no departure keeps the tree, the indented line is still the nearest form (a paragraph,
  // not a metadata block), and the paragraph is reported.
  if (!keep) lose(w, node, null)
}


/** C2-W-035: `=`, one per level, and one space; a continuation line stands at the column of the heading's text. */
function heading(w: Writer, node: HeadingNode, prefix: string, flags: number): void {
  let level = node.level
  if (level > HEADING_MAX) {
    lose(w, node, 'level')
    level = HEADING_MAX
  }
  textLeaf(w, node, prefix, flags, `${HEADING_MARK.repeat(level)} `, ' '.repeat(level + 1))
}

/** C2-W-058: an include directive in the spelling the renderer shows too (C2-H-171). */
function include(w: Writer, node: IncludeNode, prefix: string, flags: number): void {
  attributeLine(w, node, prefix)
  // C2-B-202, C2-W-117: an empty path and a path with a line break have no spelling.
  if (node.path === '' || node.path.includes('\n')) lose(w, node, 'path')
  const source = includeSource(node, w.facts?.get(node)?.optionSpelling)
  const unread = w.directSpelling ? null : unreadField(node, source)
  if (unread !== null) lose(w, node, unread)
  emit(w, prefix, source)
  // C2-N-080: the caption of a code include stands below its directive.
  caption(w, node.caption, prefix, flags)
}

/**
 * C2-W-055, C2-W-117: `*[key]:`, one space and the expansion. A line break of a supplied expansion is written as a
 * space, and spaces and tabs at its end are left out, since they end the line (C2-W-022); both are reported.
 */
function abbreviationDefinition(w: PlanWriter & RepairWriter & Pick<Writer, 'prewrittenAttributes'>,
  node: AbbreviationDefNode, prefix: string): void {
  attributeLine(w, node, prefix)
  const expansion = node.expansion.replaceAll('\n', ' ')
  let end = expansion.length
  while (end > 0 && (expansion[end - 1] === ' ' || expansion[end - 1] === '\t')) end--
  if (end < node.expansion.length || expansion !== node.expansion) lose(w, node, 'expansion')
  emit(w, prefix, `*[${node.key}]: ${expansion.slice(0, end)}`)
}

function isLineBreak(node: Node): boolean {
  return node.type === 'soft_break' || node.type === 'hard_break'
}

export function holdsBreak(nodes: readonly Node[]): boolean {
  return nodes.some((node) => isLineBreak(node) || holdsInSlot(node))
}

function holdsInSlot(node: Node): boolean {
  let found = false
  forEachSlot(node, (nodes) => { if (!found && holdsBreak(nodes as Node[])) found = true })
  return found
}

/**
 * Puts one space in `copy` for each line break of `original`, the list it was cloned from, and collects those spaces.
 * Each copied node stands for its original, so a loss on it is located in the tree (C2-W-159).
 */
function spaceBreaks(copy: Node[], original: readonly Node[], spaces: Set<Node>): void {
  for (let at = 0; at < copy.length; at++) {
    const source = original[at]!
    if (isLineBreak(source)) {
      const space: TextNode = { type: 'text', value: ' ' }
      spaces.add(space)
      copy[at] = space
    } else {
      const slots: (readonly Node[])[] = []
      forEachSlot(source, (nodes) => { slots.push(nodes) })
      let slot = 0
      forEachSlot(copy[at]!, (nodes) => { spaceBreaks(nodes as Node[], slots[slot++]!, spaces) })
    }
    setStandIn(copy[at]!, standIn(source))
    spellsInPlaceOf(copy[at]!, source)
  }
}

/** A copy of the inline nodes with every line break, in any slot, as one space, or null where there is none. */
function spacedBreaks(nodes: readonly Inline[], endsLine = true): Inline[] | null {
  if (!holdsBreak(nodes)) return null
  const copy = cloneTree(nodes as Inline[])
  const spaces = new Set<Node>()
  spaceBreaks(copy, nodes, spaces)
  if (endsLine) dropEndSpaces(copy, spaces)
  return copy
}

/**
 * C2-W-151: the space of a break that ends the line, also inside small caps, which are not written, is no source.
 * Whether only such spaces, or nothing, were left: then the nodes before them end the line too.
 */
function dropEndSpaces(nodes: Node[], spaces: ReadonlySet<Node>): boolean {
  for (let at = nodes.length - 1; at >= 0; at--) {
    const node = nodes[at]!
    if (node.type === 'small_caps') {
      if (!dropEndSpaces(node.children, spaces)) return false
    } else if (spaces.has(node)) {
      nodes.splice(at, 1)
    } else {
      return false
    }
  }
  return true
}

/** One copy per value and write, so each round of the writer reports on the same nodes and a loss is found once. */
const ONE_LINE = new WeakMap<Writer, Map<readonly Inline[], Inline[] | null>>()

/** The snippet value as it is written on one line: `spacedBreaks`, but a hard break at the end is a backslash (C2-W-159). */
function onOneLine(w: Writer, nodes: readonly Inline[]): Inline[] | null {
  let copies = ONE_LINE.get(w)
  if (copies === undefined) ONE_LINE.set(w, copies = new Map<readonly Inline[], Inline[] | null>())
  let spaced = copies.get(nodes)
  if (spaced === undefined) copies.set(nodes, spaced = spacedValue(nodes))
  return spaced
}

function spacedValue(nodes: readonly Inline[]): Inline[] | null {
  const last = nodes.at(-1)
  if (last?.type !== 'hard_break') return spacedBreaks(nodes)
  const spaced = spacedBreaks(nodes.slice(0, -1), false)
  return spaced === null ? null : [...spaced, last]
}

/**
 * C2-W-159: `{$`, the name, the attributes as the parts of one block, `}: ` and the value on one line. A line break
 * of a supplied value with content behind it is written as one space and reported.
 */
function snippetDefinition(w: Writer, node: SnippetDefinitionNode, prefix: string, flags: number): void {
  const block = braceBlock(node)
  const marker = '{$' + node.name + (block === '' ? '' : ` ${block.slice(1, -1)}`) + '}: '
  const spaced = onOneLine(w, node.children)
  if (spaced !== null) lose(w, node, null)
  const children = spaced ?? node.children
  w.lead = (w.lead ?? prefix) + marker
  const authored = w.authoredLeaves.get(node)
  if (authored !== undefined) return emitLines(w, prefix, '', authored)
  escapeBacktickKind(w, children)
  const content = planLeaf(w, children, flags, writeContent(w, children, flags), AS_CONTENT, AFTER_MARK)
  w.trialSpellings?.set(node, content)
  emitLines(w, prefix, '', content)
}

/** C2-W-159: a block use alone on its line. */
function snippetUse(w: PlanWriter, node: SnippetUseNode, prefix: string): void {
  emit(w, prefix, snippetUseSpelling(node.name))
}

/** An odd backslash run in a final line comment would consume the closing quote or bracket. */
function beforeDelimiter(nodes: readonly Node[], text: string): string {
  const last = nodes.at(-1)
  if (last?.type !== 'comment' || last.form !== 'line') return text
  let at = text.length
  while (at > 0 && text[at - 1] === ESCAPE_MARK) at--
  return (text.length - at) % 2 === 0 ? text : text + ' '
}

function leafExtension(w: Writer, node: LeafExtensionNode, prefix: string, flags: number): void {
  const authored = w.authoredLeaves.get(node)
  if (authored !== undefined) return emit(w, prefix, `::${node.name}[${beforeDelimiter(node.children, authored)}]${braceBlock(node)}`)
  escapeLabelBackticks(w, node.children)
  if (!w.directSpelling) escapeUnpairedBrackets(w, node.children, flags)
  let label = beforeDelimiter(node.children, writeInlines(w, node.children, flags))
  // Another escape rule can take one bracket of a pair, as in `[a](b)`; then every text bracket takes one.
  if (!w.directSpelling && !closesLeafLabel(node.name, label)) {
    escapeTextBrackets(w, node.children)
    label = beforeDelimiter(node.children, writeInlines(w, node.children, flags))
  }
  w.trialSpellings?.set(node, label)
  if (label.includes('\n')) lose(w, node, 'field-unspellable')
  emit(w, prefix, `::${node.name}[${label}]${braceBlock(node)}`)
}

/** A text run touching a code opener must remain text when the label is scanned for its closing bracket. */
function escapeLabelBackticks(w: Pick<Writer, 'escapes'>, nodes: readonly Node[]): void {
  for (let at = 0; at < nodes.length; at++) {
    const text = nodes[at]!
    if ('children' in text) escapeLabelBackticks(w, text.children)
    const next = nodes[at + 1]
    if (text.type !== 'text' || (next?.type !== 'code' && next?.type !== 'raw_inline')) continue
    const end = text.value.length
    if (end === 0 || text.value[end - 1] !== CODE_MARK) continue
    let start = end - 1
    while (start > 0 && text.value[start - 1] === CODE_MARK) start--
    const escapes = new Set(w.escapes.get(text) ?? [])
    for (let offset = start; offset < end; offset++) escapes.add(offset)
    w.escapes.set(text, [...escapes].sort((a, b) => a - b))
  }
}

function closesLeafLabel(name: string, label: string): boolean {
  const line = `::${name}[${label}]`
  return leafExtensionParts(line, 0, line.length)?.labelEnd === line.length - 1
}

function escapeTextBrackets(w: Pick<Writer, 'escapes'>, nodes: readonly Node[]): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      for (let at = 0; at < node.value.length; at++) {
        if (isBracketMark(node.value[at])) addEscape(w, node, at)
      }
    } else if ('children' in node) escapeTextBrackets(w, node.children)
  }
}

function addEscape(w: Pick<Writer, 'escapes'>, node: TextNode, at: number): void {
  w.escapes.set(node, [...new Set([...(w.escapes.get(node) ?? []), at])].sort((x, y) => x - y))
}

/** A bracket of the label as the line shape counts it: its text node and offset, or none where no backslash can go. */
type LabelBracket = [TextNode | null, number]

// A character no spelling holds, which marks where the children of a node stand in its spelling.
const HOLE = '\uE000'

/**
 * C2-B-238: the line's label is found by raw bracket counting, also of the brackets inside a code span or a
 * destination, which take no backslash. A text bracket that would close the label early, or stay open at its end,
 * takes one.
 */
function escapeUnpairedBrackets(w: Writer, nodes: readonly Node[], flags: number): void {
  const open: LabelBracket[] = []
  const unpaired: LabelBracket[] = []
  const mark = markLosses(w)
  const close = (bracket: LabelBracket): void => {
    if (open.pop() === undefined) unpaired.push(bracket)
  }
  const spelled = (text: string): void => {
    for (let at = 0; at < text.length; at++) {
      const char = text[at]
      if (char === ESCAPE_MARK) at++
      else if (char === BRACKET_OPEN) open.push([null, at])
      else if (char === BRACKET_CLOSE) close([null, at])
    }
  }
  const visit = (list: readonly Node[]): void => {
    for (const node of list) {
      if (node.type === 'text') textBrackets(w, node, flags, open, close)
      else if (isInlineParent(node)) {
        const [before, after] = writeInlines(w, [{ ...node, children: [{ type: 'text', value: HOLE }] } as Node], flags)
          .split(HOLE)
        spelled(before ?? '')
        visit(node.children)
        spelled(after ?? '')
      } else spelled(writeInlines(w, [node], flags))
    }
  }
  visit(nodes)
  rollBackLosses(w, mark)
  for (const [node, at] of [...unpaired, ...open]) if (node !== null) addEscape(w, node, at)
}

function textBrackets(w: Pick<Writer, 'escapes'>,
  node: TextNode, flags: number, open: LabelBracket[], close: (bracket: LabelBracket) => void): void {
  const value = node.value
  const escaped = escapeOffsets(w, node, flags)
  for (let at = 0; at < value.length; at++) {
    const char = value[at]
    if (!isBracketMark(char) || escaped.includes(at)) continue
    if (char === BRACKET_OPEN) open.push([node, at])
    else close([node, at])
  }
}

/** C2-W-159: a paragraph whose only child is an inline use reads as a block use, so it is written as one and reported. */
function paragraph(w: Writer, node: ParagraphNode, prefix: string, flags: number): void {
  const only = node.children.length === 1 ? node.children[0]! : undefined
  if (only?.type === 'snippet_use' && node.attrs === undefined && node.caption === undefined) {
    lose(w, node, null)
    return snippetUse(w, only, prefix)
  }
  textLeaf(w, node, prefix, flags, '', '')
  caption(w, node.caption, prefix, flags)
}

/** C2-W-056: a link definition; its attributes stand on the line above (C2-B-106). */
/** C2-I-079: a key of only spaces, tabs and line feeds folds to nothing, and its brackets are text. */
function loseBlankKey(w: RepairWriter, node: LinkReferenceDefinitionNode | FootnoteNode): void {
  for (const char of node.key) if (char !== ' ' && char !== '\t' && char !== '\n') return
  lose(w, node, 'key')
}

/** C2-I-013: a backslash before a parenthesis or a backslash would read as an escape, so it is escaped. */
function definitionDestination(href: string): string {
  let out = ''
  for (let at = 0; at < href.length; at++) {
    const char = href[at]!
    if (char === ESCAPE_MARK && at + 1 < href.length && DESTINATION_ESCAPES.includes(href[at + 1]!)) out += '\\'
    out += char
  }
  return out
}

function linkDefinition(w: Writer, node: LinkReferenceDefinitionNode, prefix: string): void {
  attributeLine(w, node, prefix)
  loseBlankKey(w, node)
  const href = definitionDestination(node.href)
  if (href === '') lose(w, node, 'href')
  const authored = node.tooltip
  const title = authored === undefined ? '' : ` ${quoted(authored)}`
  // C2-W-022: a definition with no destination ends at its colon.
  // C2-I-078: a label that starts with a caret opens a footnote definition; the space folds away.
  const label = `${DEFINITION_PADDING.test(node.key) ? ' ' : ''}${labelText(node.key)}`
  emit(w, prefix, `[${label}]:${href === '' && title === '' ? '' : ' '}${href}${title}`)
}

/** C2-W-024, C2-W-027: the blocks of a body behind its marker, the first on the marker line. */
function body(
  w: Writer, node: FootnoteNode | ListItemNode | DefinitionDescriptionNode, prefix: string, flags: number, mark: string, width: number,
  tight: boolean,
): void {
  // C2-W-033, C2-B-229: a body opened on the marker line of another body, behind its task box or its attributes, has
  // its content column behind its own marker there, so its continuation lines stand at that column.
  const behind = leadIndent(w, prefix)
  w.lead = (w.lead ?? prefix) + mark
  writeBlocks(w, node.children, prefix + ' '.repeat(behind + width), flags, tight)
  if (w.lead === null) return
  // C2-W-057: an empty body has no spelling.
  lose(w, node, null)
  emit(w, prefix, '')
}

function footnote(w: Writer, node: FootnoteNode, prefix: string, flags: number): void {
  attributeLine(w, node, prefix)
  loseBlankKey(w, node)
  const mark = `[^${labelText(node.key)}]: `
  // C2-B-067: a description list opened on the marker line takes its descriptions at its own column.
  const width = node.children[0]?.type === 'definition_list' ? mark.length : 2
  body(w, node, prefix, flags, mark, width, false)
}

/** C2-W-025, C2-B-040: an uppercase marker with a dot, a letter or a roman numeral, takes two spaces. */
function markerGap(marker: string): string {
  const code = marker.charCodeAt(0)
  return marker.length >= 2 && marker.endsWith(ORDERED_DOT) && code >= 65 && code <= 90 ? ' '.repeat(UPPER_DOT_GAP) : ' '
}

function listItem(w: Writer, node: ListItemNode, prefix: string, flags: number, marker: string, tight: boolean): void {
  // C2-W-051: the attributes of an item are glued to its marker.
  const head = marker + braceBlock(node)
  const gap = markerGap(marker)
  // C2-W-046: the task box holds the character of `task.mark`.
  const task = node.task
  const box = task === undefined ? '' : `[${task.mark}] `
  w.bareDotLead = marker === ORDERED_DOT && box === '' ? head + gap : null
  const mark = head + gap + box
  // C2-W-128: the task box and the attributes widen no continuation line; definitionList() indents its descriptions.
  body(w, node, prefix, flags, mark, marker.length + gap.length, tight)
}

/** The brace block above a list: its attributes, and the start value that no marker carries (C2-W-044). */
export function listAttributes(node: ListNode, start: string | null): string {
  return braceBlock(node, start === null ? {} : { keys: [['start', start]] })
}

function list(w: Writer, node: ListNode, prefix: string, flags: number): void {
  const items = node.children
  if (items.length === 0) return lose(w, node, null)
  const numbering = listMarkers(w, node)
  const block = listAttributes(node, numbering.start)
  if (w.prewrittenAttributes === node) w.prewrittenAttributes = null
  else if (block !== '') emit(w, prefix, block)
  const tight = node.spacing !== 'loose'
  for (let at = 0; at < items.length; at++) {
    // C2-W-030: a loose list has one blank line between all of its items.
    if (at > 0 && !tight) emit(w, prefix, '')
    listItem(w, items[at]!, prefix, flags, numbering.markers[at]!, tight)
  }
}

/** C2-W-060, C2-W-114: terms and descriptions with no blank line between them. */
function definitionList(w: Writer, node: DefinitionListNode, prefix: string, flags: number): void {
  const entries = node.children
  if (entries.length === 0) return lose(w, node, null)
  attributeLine(w, node, prefix)
  // C2-B-067: a description list opened on the marker line takes its descriptions at its own column, behind the box.
  writeSiblings(w, entries, prefix + ' '.repeat(leadIndent(w, prefix)), flags, ENTRIES)
  // C2-B-067: only a term opens the list. A description written first reads back as a paragraph.
  const first = entries.find((entry) => entry.type === 'definition_description' ||
    (entry.type === 'definition_term' && !isEmptyLeaf(entry.children)))
  if (first?.type !== 'definition_term') lose(w, node, null)
}

/** A block between an opener and a closer of one colon run. C2-W-032: an empty body is one blank line. */
function fenced(w: PlanWriter & Pick<Writer, 'facts' | 'colonRuns' | 'openColons' | 'directSpelling'>,
  node: Node, prefix: string, opener: string, blankWhenEmpty: boolean, write: () => void): void {
  const run = colonRun(w, node)
  emit(w, prefix, run + opener)
  const mark = w.lines.length
  write()
  if (w.lines.length === mark && blankWhenEmpty) emit(w, prefix, '')
  if (!w.openColons.has(node)) emit(w, prefix, run)
}

/**
 * C2-A-082: the number of comments at the end of a fenced quote that stand between its closer and its caption: those
 * that a list above them would read in (C2-B-138). Every other comment stands inside the fence.
 */
function commentsBelowCloser(w: Writer, node: BlockQuoteNode): number {
  const late = hasCaption(node) ? trailingComments(node.children) : 0
  const [before, first] = node.children.slice(node.children.length - late - 1)
  if (late === 0 || before === undefined || first === undefined) return 0
  if (!isReadIntoContainer(w, before, first)) return 0
  const comments = node.children.slice(-late)
  return comments.every((child) => child.type === 'comment' && child.form === 'line' && !isRegionMarker(child)) ? late : 0
}

/** C2-W-031, C2-W-082: a quote with `>` lines, or as a quote fence where the sidecar records that form. */
function blockQuote(w: Writer, node: BlockQuoteNode, prefix: string, flags: number): void {
  attributeLine(w, node, prefix)
  const children = node.children
  if (isFenced(w, node)) {
    const inside = children.length - commentsBelowCloser(w, node)
    fenced(w, node, prefix, ' >', false, () => writeBlocks(w, children.slice(0, inside), prefix, flags, false))
    for (const late of children.slice(inside)) if (late.type === 'comment') comment(w, late, prefix)
    return caption(w, node.caption, prefix, flags)
  }
  if (children.length === 0) {
    emit(w, prefix, '>')
    return caption(w, node.caption, prefix, flags)
  }
  w.lead = `${w.lead ?? prefix}> `
  w.leadSkip = columns(w.lead) - prefix.length - 2
  writeBlocks(w, children, `${prefix}> `, flags, false)
  if (w.lead !== null) emit(w, prefix, '')
  caption(w, node.caption, prefix, flags)
}

/** C2-I-102, C2-W-040: a hard break that ends a title has no line ending behind it, so it is a backslash and one space. */
function onOpenerLine(inlines: readonly Node[], title: string): string {
  return inlines.at(-1)?.type === 'hard_break' && title.endsWith('\\\n') ? `${title.slice(0, -1)} ` : title
}

function titleTail(w: Writer, node: DivNode | AdmonitionNode | DirectiveNode, flags: number): string {
  const inlines = node.title
  const authored = w.authoredLeaves.get(node)
  if (authored !== undefined) return openerTail(w, node, authored, beforeDelimiter(inlines ?? [], authored))
  // C2-B-119: the quoted title is one line of inline content behind the opener.
  if (inlines !== undefined) escapeBacktickKind(w, inlines)
  // C2-W-080: the bare line ending of a hard-break block is no spelling on an opener line.
  const own = flags & ~BARE_BREAKS
  const title = inlines === undefined ? null :
    onOpenerLine(inlines, planLeaf(w, inlines, own, writeInlines(w, inlines, own), AS_INLINES, IN_TITLE))
  const quoted = title === null ? '' : beforeDelimiter(inlines ?? [], titleQuotes(title))
  w.trialSpellings?.set(node, quoted)
  return openerTail(w, node, title, quoted)
}

/** C2-W-039: the name of a plain div is its first class, where that class can be a name with no other meaning. */
export function divName(w: Pick<Writer, 'extensions'>, node: DivNode): string | null {
  const first = node.attrs?.classes?.[0]
  if (first === undefined || !isName(first) || DIV_KINDS.has(first) || isUnclaimedDivName(node, first)) return null
  return w.extensions.some((extension) => extension.matcher?.form === 'div' && extension.matcher.name === first) ? null : first
}

/**
 * C2-W-081: the opener of a hard-break block stands for the class, which it adds last (C2-A-068). It has no place for a
 * name, so with no fact a div that its other classes name keeps the name on its opener (C2-X-008).
 */
export function usesHardBreakOpener(w: Pick<Writer, 'facts' | 'extensions'>, node: DivNode): boolean {
  const classes = node.attrs?.classes ?? NONE
  if (classes[classes.length - 1] !== HARD_BREAKS_CLASS || node.title !== undefined || node.groupLabel !== undefined) return false
  return w.facts?.get(node)?.hardBreakOpener ?? (classes.length === 1 || divName(w, node) === null || commentEndsLine(node.children))
}

/** A line comment would take the backslash of the class form, so a hard break behind one needs the opener (C2-W-079). */
function commentEndsLine(nodes: readonly Node[]): boolean {
  let found = false
  for (let at = 1; at < nodes.length && !found; at++) {
    const before = nodes[at - 1]!
    found = nodes[at]!.type === 'hard_break' && before.type === 'comment' && before.form === 'line'
  }
  for (const node of nodes) {
    if (found) break
    forEachSlot(node, (children) => { if (!found && commentEndsLine(children as Node[])) found = true })
  }
  return found
}

function div(w: Writer, node: DivNode, prefix: string, flags: number): void {
  const classes = node.attrs?.classes ?? NONE
  if (usesHardBreakOpener(w, node)) {
    attributeLine(w, node, prefix, { skipClasses: [classes.length - 1] })
    // C2-W-080: behind the opener a hard break is the bare line ending. In the class form it keeps its backslash (C2-W-079).
    return fenced(w, node, prefix, ' \\', true, () => writeBlocks(w, node.children, prefix, flags | BARE_BREAKS, false))
  }
  const write = (): void => writeBlocks(w, node.children, prefix, flags, false)
  const named = divName(w, node)
  const name = w.prewrittenAttributes === node && named !== null && braceBlock(node, { skipClasses: [0] }) === ''
    ? null : named
  attributeLine(w, node, prefix, name === null ? {} : { skipClasses: [0] })
  fenced(w, node, prefix, (name === null ? '' : ` ${name}`) + titleTail(w, node, flags), true, write)
}

/** C2-W-039: an admonition and a directive are named by their kind. */
function namedDiv(w: Writer, node: AdmonitionNode | DirectiveNode, prefix: string, flags: number): void {
  attributeLine(w, node, prefix)
  if (node.type === 'directive' && node.tocTarget !== undefined) lose(w, node, 'tocTarget')
  const opener = ` ${node.kind}${titleTail(w, node, flags)}`
  fenced(w, node, prefix, opener, true, () => writeBlocks(w, node.children, prefix, flags, false))
}

/** The number of comments at the end of `nodes`. */
function trailingComments(nodes: readonly Node[]): number {
  let count = 0
  while (count < nodes.length && nodes[nodes.length - 1 - count]!.type === 'comment') count++
  return count
}

/** C2-W-059: the comments between a figure group and its caption stand between the closer and the caption line. */
function figureGroup(w: Writer, node: FigureGroupNode, prefix: string, flags: number): void {
  // C2-B-127: the nested group is written as its opener, which reads back as a div.
  if ((flags & IN_FIGURE_GROUP) !== 0) lose(w, node, null)
  attributeLine(w, node, prefix)
  const children = node.children
  const captionNode = node.caption
  const after = hasCaption(node) ? trailingComments(children) : 0
  const inside = children.slice(0, children.length - after)
  fenced(w, node, prefix, ' figure', true, () => writeBlocks(w, inside, prefix, flags | IN_FIGURE_GROUP, false))
  for (const late of children.slice(children.length - after)) if (late.type === 'comment') comment(w, late, prefix)
  caption(w, captionNode, prefix, flags)
}

/**
 * C2-W-059, C2-A-082: a code block that carries a caption, then the comments that follow it as its siblings, then the
 * caption, with no blank line between. Returns the index of the last of those comments.
 */
export function captionedCode(w: Writer, nodes: readonly Node[], at: number, prefix: string, flags: number): number {
  const node = nodes[at]!
  if (node.type === 'code_block') codeBlock(w, node, prefix)
  else if (node.type !== 'block_extension') return at
  else if (!extensionSource(w, node, prefix)) {
    blockExtension(w, node, prefix, flags)
    return at
  }
  let last = at
  for (let next = nodes[last + 1]; next?.type === 'comment' && next.form === 'line'; next = nodes[last + 1]) {
    comment(w, next, prefix)
    last++
  }
  caption(w, writtenCaption(node), prefix, flags)
  return last
}

/** C2-W-032, C2-W-080: one line of source per `line`; an empty line block has its closer below its opener. */
function lineBlock(w: Writer, node: LineBlockNode, prefix: string, flags: number): void {
  attributeLine(w, node, prefix)
  fenced(w, node, prefix, ' |', false, () => {
    for (const line of node.children) {
      if (line.type === 'comment') {
        comment(w, closerFreeComment(w, line), prefix)
        continue
      }
      const children = stanzaInlines(line)
      const content = w.authoredLeaves.get(line) ?? lineContent(w, children, flags | BARE_BREAKS)
      w.trialSpellings?.set(line, content)
      emitLines(w, prefix, '', content)
      // An empty line ends the stanza, so nothing stands above a comment that a lazy line could join.
      for (const late of line.children.slice(children.length)) {
        if (late.type === 'comment') lazyComment(w, late, content === '' ? '' : prefix)
      }
    }
  })
}

/**
 * C2-B-111, C2-B-123 (CC-143): a bare colon run in the body of a comment block closes the line block, whose run is
 * three colons. Such a value has no spelling (C2-W-117); the nearest form leaves those lines out.
 */
function closerFreeComment(w: RepairWriter, node: CommentNode): CommentNode {
  if (node.form !== 'block') return node
  const lines = node.value.split('\n')
  const kept = lines.filter((line) => !BARE_DIV_LINE.test(line))
  if (kept.length === lines.length) return node
  lose(w, node, 'value')
  return { ...node, value: kept.join('\n') }
}

/**
 * C2-B-024: a line comment at the end of a line of a stanza is a lazy comment-only line, which its containers do not
 * own. At the top level every line is owned, so it has no spelling there.
 */
function lazyComment(w: PlanWriter & RepairWriter, node: CommentNode, prefix: string): void {
  if (prefix === '') return lose(w, node, null)
  emit(w, '', lineCommentText(w, node, node.value))
}

/** A line of a line block. A hard break at its end is the backslash that ends its source line, behind the text as it is. */
function lineContent(w: Writer, nodes: readonly Node[], flags: number): string {
  escapeBacktickKind(w, nodes)
  if (nodes[nodes.length - 1]?.type !== 'hard_break') {
    return planLeaf(w, nodes, flags, writeContent(w, nodes, flags), AS_CONTENT, LINE_START)
  }
  const last = nodes[nodes.length - 1]
  if (last !== undefined) loseAtomAttributes(w, last)
  return planLeaf(w, nodes, flags, `${writeInlines(w, nodes.slice(0, -1), flags)}\\`, AS_LINE, LINE_START)
}

/** C2-A-175: a node with no spelling of its own is its children, or its fallback. */
function childrenOnly(w: Writer, node: Node, prefix: string, flags: number): void {
  lose(w, node, null)
  const fallback = 'fallback' in node ? node.fallback : undefined
  writeBlocks(w, fallback ?? childNodes(node), prefix, flags, false)
}

function extensionSpelling(w: Writer, node: BlockExtensionNode): string | null {
  const source = node.source
  if (source === undefined) return null
  const fence = matchingFence(node)
  // Claimed fences retain the decoded title. Its text requests belong to
  // the same rollback group as those on the ordinary code block.
  const title = source.title !== undefined && fence !== undefined
    ? `"${spelledCodeTitle(w, fence, source.title)}"` : undefined
  const spelling = sourceSpelling(source, w.directSpelling, title)
  return spelling === null || node.source?.form !== 'leaf' ? spelling : `${spelling.trimEnd()}${braceBlock(node)}\n`
}

function blockExtension(w: Writer, node: BlockExtensionNode, prefix: string, flags: number): void {
  if (extensionSource(w, node, prefix)) return caption(w, writtenCaption(node), prefix, flags)
  loseToFallback(w, node)
  writeBlocks(w, node.fallback, prefix, flags, false)
}

/** Writes the source form of `node` without its caption, or returns false where it has none that reads back. */
function extensionSource(w: Writer, node: BlockExtensionNode, prefix: string): boolean {
  const spelling = extensionSpelling(w, node)
  if (spelling !== null) {
    let source = w.extensionSources.get(node)
    if (source === undefined) {
      source = { canonical: w.directSpelling || canonicalExtensionBody(node, w) }
      w.extensionSources.set(node, source)
    }
    if (w.directSpelling || (source.canonical && (source.readsBack ??= sourceFormReadsBack(w, node, spelling)))) {
      w.plan?.opaqueBlocks.add(node)
      if (node.source?.form !== 'leaf') attributeLine(w, node, prefix)
      for (const line of spelling.trimEnd().split('\n')) emit(w, prefix, line)
      return true
    }
  }
  return false
}


function sourceFormReadsBack(w: Writer, node: BlockExtensionNode, spelling: string): boolean {
  if (matchesVerifiedSource(w, node, spelling)) return true
  try {
    const attrs = node.source?.form === 'leaf' ? '' : braceBlock(node)
    const probe = attrs === '' ? spelling : `${attrs}\n${spelling}`
    const parsed = parseChunk(w, probe).children[0]
    // C2-W-050: a value with a line feed reads back with the spaces it is written with.
    const expected = withoutCaption((w.lineFeedValues ? withSpelledValues(node) : undefined) ?? node)
    if (!ownsExtension(w, node)) return sourceCoreEquivalent(expected, parsed, w) && sameHostFields(expected, parsed)
    return parsed !== undefined && treesEqual(expected, parsed)
  } catch { return false }
}

/** An unchanged source form already read back as this node in the formatter's parse. */
function matchesVerifiedSource(w: Pick<Writer, 'verifiedSourceBytes'>,
  node: BlockExtensionNode, spelling: string): boolean {
  const original = w.verifiedSourceBytes
  const pos = node.pos
  if (original === undefined || pos === undefined || node.attrs !== undefined) return false
  const written = new TextEncoder().encode(spelling)
  const length = written.length - 1 // The source position ends before the trailing line feed.
  if (pos.endOffset - pos.startOffset !== length) return false
  for (let at = 0; at < length; at++) if (original[pos.startOffset + at] !== written[at]) return false
  return true
}

function table(w: Writer, node: TableNode, prefix: string, flags: number): void {
  writeTable(w, node, prefix, flags)
  caption(w, node.caption, prefix, flags)
}

let WRITERS: BlockWriters | undefined

/** The phase modules refer back to dispatch, so resolve handlers after their imports initialize. */
function writers(): BlockWriters {
  return WRITERS ??= {
    paragraph,
    heading,
    thematic_break: (w, node, prefix) => {
      attributeLine(w, node, prefix)
      emit(w, prefix, '***')
    },
    code_block: (w, node, prefix, flags) => {
      codeBlock(w, node, prefix)
      caption(w, node.caption, prefix, flags)
    },
    raw_block: codeBlock,
    comment,
    frontmatter,
    include,
    link_reference_definition: linkDefinition,
    abbreviation_def: abbreviationDefinition,
    snippet_definition: snippetDefinition,
    snippet_use: snippetUse,
    leaf_extension: leafExtension,
    footnote,
    list,
    definition_term: (w, node, prefix, flags) => textLeaf(w, node, prefix, flags, ':: ', '   '),
    definition_description: (w, node, prefix, flags) => body(w, node, prefix, flags, ': ', 2, false),
    definition_list: definitionList,
    block_quote: blockQuote,
    div,
    admonition: namedDiv,
    directive: namedDiv,
    figure_group: figureGroup,
    line_block: lineBlock,
    table,
    block_extension: blockExtension,
  }
}

/** Writes `node` by the writer of its type. False where its type has none. */
function writeOwn<T extends keyof NodeOfType>(w: Writer, type: T, node: NodeOfType[T], prefix: string, flags: number): boolean {
  const writer = writers()[type]
  if (writer === undefined) return false
  writer(w, node, prefix, flags)
  return true
}

export function writeBlock(w: Writer, node: Node, prefix: string, flags: number): void {
  if (!writeOwn(w, node.type, node, prefix, flags)) childrenOnly(w, node, prefix, flags)
}
