// C2-W-151: spaces and tabs that would end a source line in text are insignificant. They are taken out of the
// supplied tree while the writer runs, so neither the write nor its comparison sees them, and put back after it.
// Nodes keep their identity, so a loss is still located in the tree as supplied. An empty text that coalesces into
// a nonempty neighbor is taken out the same way (C2-A-040, C2-A-161).
import { setStandIn, standIn } from './diagnostics.ts'
import { pushAll } from './arrays.ts'
import { forEachSlot, isBreak, type Node, type TableNode, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { omittedPair, writesFallback } from './write-pairs.ts'
import { holdsLineBreak } from './write-split-lines.ts'
import { append } from './append.ts'

export const NO_BREAK_SPACE = '\u00a0'
const ONLY_CR = /^[ \t]*\r[ \t]*$/

/** The block nodes whose inline content ends at a line end. */
export const LINE_HOLDERS: ReadonlySet<string> = new Set([
  'paragraph', 'heading', 'definition_term', 'cell_paragraph', 'line', 'citation_definition',
  'snippet_definition',
])

export function trimmedEnd(value: string): number {
  let end = value.length
  while (end > 0 && (value.charCodeAt(end - 1) === 32 || value.charCodeAt(end - 1) === 9)) end--
  return end
}

/** The places in the texts of a cell at which its continuation rows start (C2-L-021). */
type WrapPoints = Map<TextNode, number[]> | null

interface Trimming {
  readonly root: Node
  /** The nodes to visit; null ends a snippet value. */
  readonly pending: (Node | null)[]
  readonly values: [TextNode, string][]
  /** Each list that lost a text, with its nodes as they were. */
  readonly removed: [Node[], Node[]][]
  /** The same for empty texts that coalesce away, shared with the cells of a table, which a table form never restores. */
  readonly coalesced: [Node[], Node[]][]
  readonly wraps: WrapPoints
  /** What a line end takes from the tree, or null in a cell, whose end is no line end. */
  readonly lost: LineEndLosses | null
  /** What the end of a cell takes from the tree, or null outside the cells of a pipe table. */
  readonly cellLost: LineEndLosses | null
  /** The line blocks with a break inside a line. */
  readonly broken: Set<Node>
  /** C2-W-159: the nodes stand in a snippet value whose breaks are still to be replaced. No space is at a line end before. */
  inValue: boolean
  /** C2-B-236: the nodes stand in a snippet value, which keeps the CR at its end and the blanks before it. */
  inSnippet: boolean
  /** Takes the texts of a run that is joined. False keeps them apart unless they hold a text note. */
  readonly onJoin: (parts: readonly Node[]) => boolean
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
  if (nodes.length === 1) return nodes[0]?.type === 'text' && nodes[0].value === ''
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

/**
 * The texts from `start` to `end` as the one text they equal (C2-A-161), so that all rounds see the same plain run. A
 * text note can report openers on both sides of a leaf boundary, so its run is joined in every write.
 */
function joinedRun(nodes: readonly Node[], start: number, end: number, { wraps, onJoin }: Trimming): TextNode | undefined {
  const parts = nodes.slice(start, end) as TextNode[]
  const first = parts[0]
  if (first === undefined || parts.length < 2) return undefined
  const value = parts.map((part) => part.value).join('')
  // A control character or lone surrogate is a field loss. Keep its original leaf for the diagnostic.
  if (/[\p{Cc}\p{Cs}]/u.test(value) || (!onJoin(parts) && !value.includes('^['))) return undefined
  const points = wraps?.size ? joinedWraps(parts, value, wraps) : []
  if (points === undefined) return undefined
  const joined: TextNode = { ...first, type: 'text', value }
  if (points.length > 0) wraps?.set(joined, points)
  setStandIn(joined, standIn(parts.find((part) => standIn(part) === part) ?? first))
  return joined
}

/** Drops each empty text of a run of plain texts that holds a nonempty one: coalescing leaves nothing of it. */
function dropEmptyTexts(nodes: Node[], run: Trimming): void {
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
    const joined = joinedRun(original, start, end, run)
    if (joined !== undefined) nodes[kept++] = joined
    else for (let at = start; at < end; at++) if (!mixed || (original[at] as TextNode).value !== '') nodes[kept++] = original[at]!
    start = end
  }
  if (kept === nodes.length) return
  nodes.length = kept
  run.coalesced.push([nodes, original])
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

/** `line` without the spaces and tabs at its end, before a CR too, which the line ending takes (C2-W-016). */
function trimLine(line: string): string {
  const cr = line.endsWith('\r') ? '\r' : ''
  const text = line.slice(0, line.length - cr.length)
  return text.slice(0, trimmedEnd(text)) + cr
}

/** `value` without the spaces and tabs before each line feed in it. The line feed itself stays a loss of the text. */
function trimInnerLines(value: string): string {
  const lines = value.split('\n')
  const last = lines.pop() ?? ''
  return [...lines.map(trimLine), last].join('\n')
}

/** What stands behind a place in its line: content, the line ending, or the one CR that the line ending takes. */
type Behind = 'content' | 'line' | 'cr'

/**
 * Trims `nodes` right to left, so a text before a dropped text sees what follows it then. `behind` says what stands
 * behind the list. Returns what stands behind the place where the list starts, with nothing of the list before it.
 */
function trimList(nodes: Node[], behind: Behind, run: Trimming): Behind {
  let ends = behind
  let dropped: Set<Node> | undefined
  for (let at = nodes.length - 1; at >= 0; at--) {
    const child = nodes[at]!
    if (child.type === 'soft_break') ends = 'line'
    else if (child.type === 'text') {
      const starts = trimText(child, ends, run)
      ends = starts ?? ends
      if (starts === null) (dropped ??= new Set()).add(child)
    } else ends = trimUnwritten(child, ends, run)
  }
  if (dropped !== undefined) dropTexts(nodes, dropped, run)
  return ends
}

/** `supplied` without the blanks before its line feeds and, where its line ends behind it, at its end. */
function trimmedValue(supplied: string, behind: Behind, run: Trimming): string {
  const inner = run.lost !== null && supplied.includes('\n') ? trimInnerLines(supplied) : supplied
  if (behind === 'content') return inner
  const kept = inner.slice(0, trimmedEnd(inner))
  return takesCr(behind, run) ? trimLine(kept) : kept
}

/** Whether the line ending takes a CR here. In a cell the row goes on behind it, and a snippet value keeps it. */
function takesCr(behind: Behind, run: Trimming): boolean {
  return behind === 'line' && run.lost !== null && !run.inSnippet
}

/** What the start of `value` is for the text before it: a line ending of its own has its CR already. */
function startOf(value: string, run: Trimming): Behind {
  if (run.lost === null) return 'content'
  if (value.startsWith('\r\n')) return 'cr'
  return value.startsWith('\n') ? 'line' : 'content'
}

/** Trims one text. Returns what stands behind the place before it, or null where nothing of it is left and the caller drops it. */
function trimText(text: TextNode, behind: Behind, run: Trimming): Behind | null {
  // The attribute block of a text follows it, so its spaces end no line.
  if (!isPlainText(text)) return 'content'
  const supplied = text.value
  if (supplied === '') return behind
  // In a cell a line feed is written as a space, so it ends no line there.
  if (behind === 'content' && (run.lost === null || !supplied.includes('\n'))) return 'content'
  const value = trimmedValue(supplied, behind, run)
  if (value === '') return null
  if (value !== supplied) {
    run.values.push([text, supplied])
    text.value = value
  }
  return value === '\r' && takesCr(behind, run) ? 'cr' : startOf(value, run)
}

/**
 * C2-W-151: a node that is not written does not count as something behind a blank, so its content is trimmed as part of
 * the list around it. Any other node waits in `pending`.
 */
function trimUnwritten(node: Node, behind: Behind, run: Trimming): Behind {
  if (omittedPair(node)) return behind
  if (node.type === 'small_caps') return trimContent(node.children, behind, run)
  if (node.type === 'inline_extension' && writesFallback(node) && braceBlock(node) === '') {
    return trimContent(node.fallback ?? node.children, behind, run)
  }
  if (node.type !== 'ruby') {
    run.pending.push(node)
    return 'content'
  }
  let before = behind
  // C2-A-175: the parentheses around an annotation are written, so no line ends behind either list.
  for (const pair of [...node.pairs].reverse()) {
    trimContent(pair.annotation, 'content', run)
    before = trimContent(pair.base, 'content', run)
  }
  return before
}

function trimContent(nodes: Node[], behind: Behind, run: Trimming): Behind {
  dropEmptyTexts(nodes, run)
  const before = trimList(nodes, behind, run)
  spellLineEnds(nodes, behind === 'line', run)
  return before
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
  const lost = run.lost ?? run.cellLost
  if (lost === null || run.inValue || !nodes.some((node) => node.type === 'non_breaking_space')) return
  const spelled: Node[] = []
  const before = lost.length
  const firstContent = nodes.findIndex((node) => !isBreak(node))
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]
    if (node === undefined) break
    const end = node.type === 'non_breaking_space' ? spaceAtLineEnd(nodes, at, atLineEnd, at === firstContent, run) : null
    if (end === null) {
      spelled.push(node)
      continue
    }
    append(lost, end)
    at = nodes.indexOf(end.at(-1)?.[0] ?? node, at)
    addSpace(spelled, node)
  }
  if (lost.length === before) return
  run.removed.push([nodes, [...nodes]])
  nodes.length = spelled.length
  for (const [at, node] of spelled.entries()) nodes[at] = node
}

/**
 * The space `nodes[at]` and the CR behind it, as a line end takes them, or null where the space ends no line. `isAlone`: only
 * breaks stand in front of it.
 */
function spaceAtLineEnd(nodes: readonly Node[], at: number, atLineEnd: boolean, isAlone: boolean,
  run: Trimming): LineEndLosses | null {
  const space = nodes[at]
  if (space === undefined) return null
  const behind = filledIndex(nodes, at + 1)
  // In a cell a line break is a space, so only the end of the content ends the line. Alone there, the escape keeps the cell.
  if (run.lost === null) return atLineEnd && !isAlone && behind === nodes.length ? [[space, null]] : null
  const cr = nodes[behind]
  const hasCr = cr?.type === 'text' && ONLY_CR.test(cr.value)
  if (!endsLineBefore(nodes[hasCr ? filledIndex(nodes, behind + 1) : behind], atLineEnd, isAlone)) return null
  return hasCr ? [[space, null], [cr, 'value']] : [[space, null]]
}

/** The place from `at` on of the first node that is no empty text, which stands for nothing (C2-A-161). */
function filledIndex(nodes: readonly Node[], at: number): number {
  let index = at
  for (let node = nodes[index]; node !== undefined && isPlainText(node) && node.value === ''; node = nodes[index]) index++
  return index
}

/** Whether the line ends before `next`: at a break, where the content ends, or behind content at a line feed of a text. */
function endsLineBefore(next: Node | undefined, atLineEnd: boolean, isAlone: boolean): boolean {
  if (next === undefined) return atLineEnd
  return next.type === 'soft_break' || (next.type === 'text' && !isAlone && /^\r?\n/.test(next.value))
}

/** Adds U+00A0 for `space` to `nodes`, joined to the text at the end. A copy takes it, as a tree may hold one node at two places. */
function addSpace(nodes: Node[], space: Node): void {
  const last = nodes.at(-1)
  if (last === undefined || !isPlainText(last)) {
    const text: TextNode = { type: 'text', value: NO_BREAK_SPACE }
    setStandIn(text, space)
    nodes.push(text)
    return
  }
  const joined: TextNode = { ...last, type: 'text', value: last.value + NO_BREAK_SPACE }
  setStandIn(joined, standIn(last))
  nodes[nodes.length - 1] = joined
}

function drain(run: Trimming, delimited: (table: TableNode) => boolean): void {
  for (;;) {
    const node = run.pending.pop()
    if (node === undefined) return
    if (node === null) {
      run.inValue = false
      run.inSnippet = false
      continue
    }
    if (node.type === 'text') continue
    if (node.type === 'snippet_definition') run.inSnippet = true
    if (node.type === 'snippet_definition' && node !== run.root) {
      run.inValue = true
      run.pending.push(null)
    }
    const holder = LINE_HOLDERS.has(node.type)
    forEachSlot(node, (list, step, single) => {
      if (node.type === 'line_block' && holdsLineBreak(list)) run.broken.add(node)
      if (single) for (const child of list) run.pending.push(child as Node)
      else if (node.type === 'table' && step === 'children') {
        dropEmptyTexts(list as Node[], run)
        trimCells(node, list as Node[], run, delimited)
      } else trimContent(list as Node[], holder && step === 'children' ? 'line' : 'content', run)
    })
  }
}

/** A table that trimming would turn delimited keeps its cells as they are, as one that is delimited already. */
function trimCells(table: TableNode, groups: Node[], run: Trimming, delimited: (table: TableNode) => boolean): void {
  // Before the form is chosen: the cells of a tree and of its coalesced tree pick the same form.
  dropCellEmptyTexts(groups, run)
  if (delimited(table)) return
  const cells: Trimming = { ...run, pending: [...groups].reverse(), values: [], removed: [], lost: null, cellLost: [] }
  drain(cells, delimited)
  if (cells.values.length === 0 && cells.removed.length === 0) return
  if (delimited(table)) {
    restore(cells)
    return
  }
  if (cells.cellLost !== null) pushAll(run.lost ?? [], cells.cellLost)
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
 * Drops the spaces and tabs of the text nodes that would end a line, before a soft break, a line feed or at the end of
 * the content of a line holder, the text nodes that hold nothing else, and the empty texts that coalesce away.
 * `delimited` says whether a table is written in a delimited form, where a cell keeps them as data (C2-W-066) while
 * its caption is still trimmed. `wraps` gains the places of joined texts, `lost` the nodes that a line end takes, and
 * `broken` the line blocks with a break inside a line.
 * `onJoin` says which adjacent texts are joined; without it only the runs with a text note are.
 * Returns the function that restores the tree, or null where nothing changed.
 */
export function trimLineEnds(document: Node, delimited: (table: TableNode) => boolean,
  wraps: WrapPoints = null, lost: LineEndLosses | null = null, broken: Set<Node> = new Set(),
  onJoin: Trimming['onJoin'] = () => false): (() => void) | null {
  const run: Trimming = {
    root: document, inValue: false, inSnippet: false, pending: [document], values: [], removed: [], coalesced: [], wraps, lost,
    cellLost: null, broken,
    onJoin,
  }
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
