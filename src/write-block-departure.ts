// The block nodes as Carve source: the layout of C2-W-017 to C2-W-034 and the canonical forms of
// C2-W-035 to C2-W-060. A block writes its lines behind `prefix`, the prefix of its containers.
import { FRONTMATTER_OPEN } from './write-tables.ts'
import {
  childNodes,
  type Node
} from './ast.ts'
import { isTypedFrontmatterOpener } from './lines.ts'
import { hasColonRun, isLeftOpen } from './write-block-fenced.ts'
import { commentBlankLines, followingAttributes, isCommentLine } from './write-block-sequence.ts'
import type { Writer } from './write-state.ts'

type DepartureSyntax = Pick<Writer, 'facts' | 'forms' | 'topBlocks'>
type DepartureWriter = DepartureSyntax & Pick<Writer, 'openerRuns' | 'bareDotLead' | 'lead' | 'extensions' | 'softBreakDivs'>


export function keptByDeparture(w: DepartureWriter, node: Node): boolean {
  const departure = openerDeparture(w, node)
  return departure !== null && departure !== REFUSED
}

/** C2-W-154: whether the paragraph `node` is written on the line directly below the list, footnote or description list `before`. */
export function followsContainerDirectly(w: DepartureSyntax, before: Node, node: Node): boolean {
  return opensTypedBelow(w, before, node) && !leavesNoDirectLine(w, before)
}

/**
 * C2-W-155: whether the list or description list `before`, which ends in a block that takes a lazy line, is written
 * indented by one space, so the indented first line of the paragraph `node` below it stays outside the item.
 */
export function indentsContainer(w: DepartureSyntax, before: Node, node: Node | undefined): boolean {
  if (before.type !== 'list' && before.type !== 'definition_list') return false
  return node !== undefined && opensTypedBelow(w, before, node) && leavesNoDirectLine(w, before)
}

/**
 * C2-W-155: the top-level blocks from index `first` to `last` are written one space in, and the attribute line of the
 * block at `columnZero` stays at column 0 (-1 for none).
 */
export type OpenerDeparture = { readonly first: number, readonly last: number, readonly columnZero: number }

export const REFUSED: OpenerDeparture = { first: -1, last: -1, columnZero: -1 }

/**
 * C2-W-155 (carve#6418): where an attribute line of an indented block and indenting the list above it both keep the
 * tree, the attribute line goes first. Flipping this flips the order of the two departures.
 */
export const ATTRIBUTE_LINE_FIRST = true

/**
 * Per top-level index of a list or description list: the first block its run indents (-1 where the run is refused),
 * the block whose attribute line stays at column 0, and the index of the first block behind the run.
 */
export type OpenerRuns = {
  blocks: readonly Node[], index: Map<Node, number>, first: Int32Array, columnZero: Int32Array, end: Int32Array,
  passed: Uint8Array
}

export function isListLike(node: Node | undefined): boolean {
  return node?.type === 'list' || node?.type === 'definition_list'
}

/**
 * C2-W-155, C2-W-005: below a list, description list or footnote the indented block would belong to it (C2-B-025),
 * so the smallest departure is taken in a fixed order. One pass from the top, each run reusing the block above.
 */
export function openerRuns(w: DepartureWriter): OpenerRuns {
  if (w.openerRuns !== null) return w.openerRuns
  const blocks = [...w.topBlocks.keys()]
  const index = new Map(blocks.map((node, at) => [node, at]))
  const runs: OpenerRuns = {
    blocks, index, first: new Int32Array(blocks.length).fill(-1), columnZero: new Int32Array(blocks.length).fill(-1),
    end: new Int32Array(blocks.length), passed: passedComments(w, blocks),
  }
  for (let at = 0; at < blocks.length; at++) {
    const above = w.topBlocks.get(blocks[at]!)
    if (!isListLike(blocks[at])) continue
    if (above === undefined || !INDENT_TAKERS.has(above.type)) { runs.first[at] = at; continue }
    // C2-B-097, C2-B-091: an attribute line at column 0 closes the container above and still applies to the block.
    const attributed = followingAttributes(w, blocks[at]) !== ''
    if (above.type === 'footnote' || (attributed && ATTRIBUTE_LINE_FIRST)) {
      if (attributed) runs.first[at] = runs.columnZero[at] = at
      continue
    }
    const below = index.get(above)!
    runs.first[at] = runs.first[below]!
    runs.columnZero[at] = runs.columnZero[below]!
  }
  runEnds(runs)
  w.openerRuns = runs
  return runs
}

/** The index of the first block behind the run of each list or description list, past the comments it passes. */
export function runEnds(runs: OpenerRuns): void {
  for (let at = runs.blocks.length - 1; at >= 0; at--) {
    let next = at + 1
    while (runs.passed[next] === 1) next++
    runs.end[at] = isListLike(runs.blocks[at]) ? runs.end[next] ?? next : at
  }
}

/** C2-B-137: the line comments a block's predecessor passes over; they stay at column 0 and end no run. */
export function passedComments(w: Pick<Writer, 'topBlocks'>, blocks: readonly Node[]): Uint8Array {
  const passed = new Uint8Array(blocks.length)
  // The block behind a passed comment has the same predecessor as the comment, not the comment itself.
  for (let at = 0; at + 1 < blocks.length; at++) if (w.topBlocks.get(blocks[at + 1]!) !== blocks[at]) passed[at] = 1
  return passed
}

/** C2-W-155: how the list above the typed-opener paragraph `node` stays top-level, REFUSED, or null where it does not apply. */
export function openerDeparture(w: DepartureWriter, node: Node): OpenerDeparture | null {
  const list = w.topBlocks.get(node)
  if (list === undefined || !indentsContainer(w, list, node)) return null
  const runs = openerRuns(w)
  const last = runs.index.get(list)!
  const first = runs.first[last]!
  return first < 0 ? REFUSED : { first, last, columnZero: runs.columnZero[last]! }
}

/** C2-W-155: whether the top-level block `node` is written one space in for the typed-opener paragraph below its run. */
export function isIndentedTop(w: DepartureWriter, node: Node): boolean {
  if (!isListLike(node) || !w.topBlocks.has(node)) return false
  const runs = openerRuns(w)
  const at = runs.index.get(node)!
  const paragraph = runs.blocks[runs.end[at]!]
  const departure = paragraph === undefined ? null : openerDeparture(w, paragraph)
  return departure !== null && departure !== REFUSED && departure.first <= at
}

/** C2-W-155: whether the paragraph below the top-level block `node` is written in one group with it. */
export function joinsIndentedRun(w: DepartureWriter, node: Node): boolean {
  if (isIndentedTop(w, node)) return true
  if (!isCommentLine(node) || !w.topBlocks.has(node)) return false
  const runs = openerRuns(w)
  // C2-B-137: a line comment passed over inside the run belongs to the group of the list above it.
  const above = w.topBlocks.get(node)
  return runs.passed[runs.index.get(node)!] === 1 && above !== undefined && isIndentedTop(w, above)
}

export type OpenerDepartures = { readonly indented: ReadonlySet<Node>, readonly columnZero: ReadonlySet<Node> }

/** The top-level blocks of `nodes` that C2-W-155 writes one space in, and those whose attribute line stays at column 0. */
export function openerDepartures(w: DepartureWriter, nodes: readonly Node[]): OpenerDepartures {
  const indented = new Set<Node>()
  const columnZero = new Set<Node>()
  for (const node of nodes) {
    if (node.type !== 'paragraph') continue
    const departure = openerDeparture(w, node)
    if (departure === null || departure === REFUSED) continue
    const runs = openerRuns(w)
    for (let at = departure.first; at <= departure.last; at++) if (runs.passed[at] !== 1) indented.add(runs.blocks[at]!)
    if (departure.columnZero >= 0) columnZero.add(runs.blocks[departure.columnZero]!)
  }
  return { indented, columnZero }
}

/** C2-B-010: the following LF absorbs a terminal CR before block recognition. */
export function typedLine(line: string): boolean {
  const end = line.endsWith('\r') ? line.length - 1 : line.length
  return isTypedFrontmatterOpener(line, 0, end)
}

/** Whether `node` is a top-level paragraph without attributes below a container whose first line reads as a typed opener. */
export function opensTypedBelow(w: Pick<Writer, 'topBlocks'>, before: Node, node: Node): boolean {
  if (!INDENT_TAKERS.has(before.type) || node.type !== 'paragraph' || !w.topBlocks.has(node) || node.attrs !== undefined) return false
  const [lead, next, after] = node.children
  if (lead?.type !== 'smart_punctuation' || lead.source !== FRONTMATTER_OPEN) return false
  if (after !== undefined && after.type !== 'soft_break') return false
  const line = `---${next?.type === 'text' ? next.value : ''}`
  return typedLine(line)
}

export const INDENT_TAKERS: ReadonlySet<string> = new Set(['list', 'footnote', 'definition_list'])
export const LAZY_ENDS: ReadonlySet<string> = new Set([
  'list', 'list_item', 'footnote', 'block_quote', 'definition_list', 'definition_description',
])

/**
 * C2-W-154, C2-W-005: whether a column-0 line written directly below `node` fails to stand there as text: it is a lazy
 * line of the block `node` ends in, or a blank line before the comment lines `node` ends with still separates it.
 */
export function leavesNoDirectLine(w: Pick<Writer, 'facts' | 'forms'>, node: Node): boolean {
  return takesLazyLine(w, node) || blankAmongEndComments(w, node)
}

/** C2-B-137: whether a blank line stands before or among the comment lines `node` ends with, at any depth. */
export function blankAmongEndComments(w: Pick<Writer, 'facts' | 'forms'>, node: Node): boolean {
  let at = node
  while (LAZY_ENDS.has(at.type) && !hasColonRun(w, at)) {
    const children = childNodes(at)
    let last = children.length - 1
    while (last >= 0 && isCommentLine(children[last])) last--
    if (last < 0) return false
    for (let next = last + 1; next < children.length; next++) {
      if (commentBlankLines(w, children[next - 1]!, children[next]!) > 0) return true
    }
    at = children[last]!
  }
  return false
}

/** Whether a column-0 line directly below `node` would be a lazy line of the block it ends in (C2-B-024). */
export function takesLazyLine(w: Pick<Writer, 'facts' | 'forms'>, node: Node): boolean {
  let at = node
  while (LAZY_ENDS.has(at.type) && !hasColonRun(w, at)) {
    // C2-B-137: a comment line opens and closes nothing, so the block above it decides.
    const children = childNodes(at).filter((child) => !isCommentLine(child))
    if (children.length === 0) return at.type === 'list'
    at = children[children.length - 1]!
  }
  // C2-B-234: a term and a caption are labels and take no unindented line.
  return at.type === 'paragraph' || isLeftOpen(w, at)
}
