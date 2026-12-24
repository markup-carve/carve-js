// C2-W-151: spaces and tabs that would end a source line in text are insignificant. They are taken out of the
// supplied tree while the writer runs, so neither the write nor its comparison sees them, and put back after it.
// Nodes keep their identity, so a loss is still located in the tree as supplied. An empty text that coalesces into
// a nonempty neighbor is taken out the same way (C2-A-040, C2-A-161).
import { setStandIn, standIn } from './diagnostics.ts'
import { pushAll } from './arrays.ts'
import { forEachSlot, type Node, type TableNode, type TextNode } from './ast.ts'
import { splitLines } from './write-split-lines.ts'

const NO_BREAK_SPACE = '\u00a0'
const ONLY_CR = /^[ \t]*\r[ \t]*$/

/** The block nodes whose inline content ends at a line end. */
export const LINE_HOLDERS: ReadonlySet<string> = new Set([
  'paragraph', 'heading', 'definition_term', 'cell_paragraph', 'line', 'citation_definition',
])

function trimmedEnd(value: string): number {
  let end = value.length
  while (end > 0 && (value.charCodeAt(end - 1) === 32 || value.charCodeAt(end - 1) === 9)) end--
  return end
}

/** The places in the texts of a cell at which its continuation rows start (C2-L-021). */
type WrapPoints = Map<TextNode, number[]> | null

interface Trimming {
  readonly pending: Node[]
  readonly values: [TextNode, string][]
  /** Each list that lost a text, with its nodes as they were. */
  readonly removed: [Node[], Node[]][]
  /** The same for empty texts that coalesce away, shared with the cells of a table, which a table form never restores. */
  readonly coalesced: [Node[], Node[]][]
  readonly wraps: WrapPoints
  /** What a line end takes from the tree, or null in a cell, whose end is no line end. */
  readonly lost: LineEndLosses | null
  /** The nodes that stand for a part of a line of a line block, or of a node in it (`splitLines`). */
  readonly parts: Set<Node>
}

/** The nodes that have no spelling at the end of their line, each with the field its loss names. */
export type LineEndLosses = [Node, 'value' | null][]

// The attribute block of a text follows it, so a field dropped with the node is a loss.
function isPlainText(node: Node): node is TextNode {
  return node.type === 'text' && !('attrs' in node || 'data' in node || 'lang' in node || 'dir' in node || 'metadata' in node)
}

/** The end of the run of plain texts from `start`, and whether it holds an empty and a nonempty text. */
function textRun(nodes: readonly Node[], start: number): [number, boolean] {
  let end = start
  let filled = false
  let empty = false
  for (; end < nodes.length && isPlainText(nodes[end]!); end++) {
    if ((nodes[end] as TextNode).value === '') empty = true
    else filled = true
  }
  return [end, filled && empty]
}

export function needsCoalescing(nodes: readonly Node[]): boolean {
  let text = false
  for (const node of nodes) {
    if (node.type === 'text' && (text || node.value === '')) return true
    text = node.type === 'text'
  }
  return false
}

/** The wraps of `parts` as places in their joined `value`, or undefined where one has no joining space before it there. */
function joinedWraps(parts: readonly TextNode[], value: string, wraps: NonNullable<WrapPoints>): number[] | undefined {
  const points: number[] = []
  let base = 0
  for (const part of parts) {
    for (const point of wraps.get(part) ?? []) {
      const at = base + point
      if (at > 0 && (value[at - 1] !== ' ' || at === points[points.length - 1])) return undefined
      points.push(at)
    }
    base += part.value.length
  }
  return points
}

// A text note can report openers on both sides of a leaf boundary. All rounds
// must see the same plain run (C2-A-161), including repairs after the initial scan.
function noteRun(nodes: readonly Node[], start: number, end: number, wraps: WrapPoints): TextNode | undefined {
  const first = nodes[start]
  if (end - start < 2 || first?.type !== 'text') return undefined
  let value = ''
  const parts: TextNode[] = []
  for (let at = start; at < end; at++) {
    const node = nodes[at]
    if (node?.type !== 'text') return undefined
    parts.push(node)
    value += node.value
  }
  // A control character or lone surrogate is a field loss. Keep its original leaf for the diagnostic.
  if (!value.includes('^[') || /[\p{Cc}\p{Cs}]/u.test(value)) return undefined
  const points = wraps?.size ? joinedWraps(parts, value, wraps) : []
  if (points === undefined) return undefined
  const joined: TextNode = { ...first, type: 'text', value }
  if (points.length > 0) wraps?.set(joined, points)
  setStandIn(joined, first)
  return joined
}

/** Drops each empty text of a run of plain texts that holds a nonempty one: coalescing leaves nothing of it. */
function dropEmptyTexts(nodes: Node[], { coalesced, wraps }: Trimming): void {
  if (!needsCoalescing(nodes)) return
  // By position, not by node: a supplied tree may hold one node object at two places.
  const original = [...nodes]
  let kept = 0
  for (let start = 0; start < original.length;) {
    const [end, mixed] = textRun(original, start)
    if (end === start) {
      nodes[kept++] = original[start++]!
      continue
    }
    const note = noteRun(original, start, end, wraps)
    if (note !== undefined) nodes[kept++] = note
    else for (let at = start; at < end; at++) if (!mixed || (original[at] as TextNode).value !== '') nodes[kept++] = original[at]!
    start = end
  }
  if (kept === nodes.length) return
  nodes.length = kept
  coalesced.push([nodes, original])
}

/** Every list below the groups of a table. */
function dropCellEmptyTexts(groups: Node[], run: Trimming): void {
  dropEmptyTexts(groups, run)
  const pending = [...groups]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') continue
    forEachSlot(node, (list, _, single) => {
      if (!single) dropEmptyTexts(list as Node[], run)
      for (const child of list) pending.push(child as Node)
    })
  }
}

/** Right to left, so a text before a dropped text sees what follows it then. The list is compacted once. */
function trimList(nodes: Node[], atLineEnd: boolean, single: boolean, run: Trimming): void {
  let next: Node | undefined
  let dropped: Set<Node> | undefined
  for (let i = nodes.length - 1; i >= 0; i--) {
    const child = nodes[i]!
    const after = next
    next = child
    if (child.type !== 'text') {
      run.pending.push(child)
      continue
    }
    // The attribute block of a text follows it, so its spaces end no line.
    if (!isPlainText(child)) continue
    if (single || (after === undefined ? !atLineEnd : after.type !== 'soft_break')) continue
    const end = trimmedEnd(child.value)
    if (end === child.value.length) continue
    if (end > 0) {
      run.values.push([child, child.value])
      child.value = child.value.slice(0, end)
      continue
    }
    next = after
    dropped ??= new Set()
    dropped.add(child)
  }
  if (dropped !== undefined) dropTexts(nodes, dropped, run)
}

function dropTexts(nodes: Node[], dropped: ReadonlySet<Node>, run: Trimming): void {
  run.removed.push([nodes, [...nodes]])
  let kept = 0
  for (const child of nodes) if (!dropped.has(child)) nodes[kept++] = child
  nodes.length = kept
}

/**
 * C2-W-016, C2-W-022: a no-break space at a line end is written as U+00A0, and a CR behind it is not written. Both are
 * lost, so the leaf takes the text that its line reads back as, and the repair rounds compare that.
 */
function spellLineEnds(nodes: Node[], atLineEnd: boolean, run: Trimming): void {
  const { lost } = run
  if (lost === null || !nodes.some((node) => node.type === 'non_breaking_space')) return
  const spelled: Node[] = []
  const before = lost.length
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]
    if (node === undefined) break
    const end = node.type === 'non_breaking_space' ? spaceAtLineEnd(nodes, at, atLineEnd) : null
    if (end === null) {
      spelled.push(node)
      continue
    }
    lost.push(...end)
    at += end.length - 1
    addSpace(spelled)
  }
  if (lost.length === before) return
  run.removed.push([nodes, [...nodes]])
  nodes.length = spelled.length
  for (const [at, node] of spelled.entries()) nodes[at] = node
}

/** The space `nodes[at]` and the CR behind it, as a line end takes them, or null where the space ends no line. */
function spaceAtLineEnd(nodes: readonly Node[], at: number, atLineEnd: boolean): LineEndLosses | null {
  const [space, behind, last] = nodes.slice(at, at + 3)
  if (space === undefined) return null
  const cr = behind?.type === 'text' && ONLY_CR.test(behind.value) ? behind : undefined
  const next = cr === undefined ? behind : last
  if (next === undefined ? !atLineEnd : next.type !== 'soft_break') return null
  return cr === undefined ? [[space, null]] : [[space, null], [cr, 'value']]
}

/** Adds U+00A0 to `nodes`, joined to the text at the end. A copy takes it, as a tree may hold one node at two places. */
function addSpace(nodes: Node[]): void {
  const last = nodes.at(-1)
  if (last === undefined || !isPlainText(last)) {
    nodes.push({ type: 'text', value: NO_BREAK_SPACE })
    return
  }
  const joined: TextNode = { ...last, type: 'text', value: last.value + NO_BREAK_SPACE }
  setStandIn(joined, standIn(last))
  nodes[nodes.length - 1] = joined
}

function splitBlock(blocks: Node[], { lost, parts, removed }: Trimming): void {
  const lines = lost === null ? null : splitLines(blocks, lost, parts)
  if (lines === null) return
  removed.push([blocks, [...blocks]])
  blocks.length = 0
  pushAll(blocks, lines)
}

function drain(run: Trimming, delimited: (table: TableNode) => boolean): void {
  for (;;) {
    const node = run.pending.pop()
    if (node === undefined) return
    if (node.type === 'text') continue
    const holder = LINE_HOLDERS.has(node.type)
    forEachSlot(node, (list, step, single) => {
      if (!single) dropEmptyTexts(list as Node[], run)
      if (node.type === 'line_block' && step === 'children') splitBlock(list as Node[], run)
      if (node.type === 'table' && step === 'children') trimCells(node, list as Node[], run, delimited)
      else {
        const atLineEnd = holder && step === 'children'
        trimList(list as Node[], atLineEnd, single, run)
        if (!single) spellLineEnds(list as Node[], atLineEnd, run)
      }
    })
  }
}

/** A table that trimming would turn delimited keeps its cells as they are, as one that is delimited already. */
function trimCells(table: TableNode, groups: Node[], run: Trimming, delimited: (table: TableNode) => boolean): void {
  // Before the form is chosen: the cells of a tree and of its coalesced tree pick the same form.
  dropCellEmptyTexts(groups, run)
  if (delimited(table)) return
  const cells: Trimming = { ...run, pending: [...groups].reverse(), values: [], removed: [], lost: null }
  drain(cells, delimited)
  if (delimited(table)) {
    restore(cells)
    return
  }
  pushAll(run.values, cells.values)
  pushAll(run.removed, cells.removed)
}

function restoreLists(removed: readonly [Node[], Node[]][]): void {
  for (let list = removed.length - 1; list >= 0; list--) {
    const [nodes, original] = removed[list]!
    nodes.length = original.length
    for (let at = 0; at < original.length; at++) nodes[at] = original[at]!
  }
}

function restore({ values, removed }: Trimming): void {
  restoreLists(removed)
  for (const [text, value] of values) text.value = value
}

/**
 * Drops the spaces and tabs at the end of each text node that stands before a soft break or at the end of the
 * content of a line holder, the text nodes that hold nothing else, and the empty texts that coalesce away.
 * `delimited` says whether a table is written in a delimited form, where a cell keeps them as data (C2-W-066) while
 * its caption is still trimmed. `wraps` gains the places of joined texts, `lost` the nodes that a line end takes, and
 * `parts` the nodes that stand for a part of another.
 * Returns the function that restores the tree, or null where nothing changed.
 */
export function trimLineEnds(document: Node, delimited: (table: TableNode) => boolean,
  wraps: WrapPoints = null, lost: LineEndLosses | null = null, parts: Set<Node> = new Set()): (() => void) | null {
  const run: Trimming = { pending: [document], values: [], removed: [], coalesced: [], wraps, lost, parts }
  drain(run, delimited)
  if (run.values.length === 0 && run.removed.length === 0 && run.coalesced.length === 0) return null
  return () => {
    restore(run)
    restoreLists(run.coalesced)
  }
}

/** Whether only spaces and tabs follow the last CR of `line`; a lone CR before other content is no line end (C2-B-010). */
function endsWithCr(line: string): boolean {
  let at = line.length - 1
  while (at >= 0 && (line.charCodeAt(at) === 32 || line.charCodeAt(at) === 9)) at--
  return at >= 0 && line.charCodeAt(at) === 13
}

export function countCrEnds(lines: readonly string[]): number {
  let count = 0
  for (const line of lines) if (endsWithCr(line)) count++
  return count
}
