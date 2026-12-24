// C2-W-088, C2-W-091: whether the bare text of a written leaf block reports a bracket whose backslash then stays.
import { childNodes, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { parseChunk } from './write-readback.ts'
import { leafBlocks } from './write-text-nodes.ts'
import type { ReadbackWriter, Writer } from './write-state.ts'
import { BRACKET_OPEN_CODE, ESCAPE_CODE, isBracketPrefixCode } from './write-tables.ts'
import { isAsciiPunctuation } from './unicode.ts'

type PruneWriter = ReadbackWriter & Pick<Writer, 'parsed'>

/** What the bare parse opens on brackets in one leaf block, by the UTF-8 range of that block in the written source. */
interface LeafReport {
  from: number
  to: number
  /** The block holds more nodes of one type that open on a bracket than the tree: every `[` takes a backslash. */
  all: boolean
  /** The nodes the tree does not hold at their place, by their start in the bare source. */
  opened: ReadonlySet<number>
  /** A text of the tree is written with a bare `[`, so only the reported openers took a backslash (CC-8869). */
  bareLeft: boolean
}

/** Whether the bare parse of the leaf block at `byte` of `source` reports the bracket whose backslash stands there. */
export function reportsBracket(w: PruneWriter, source: string, byte: number): boolean {
  if (w.parsed === null) return false
  if (cache.source !== source || cache.parsed !== w.parsed) {
    cache = { source, parsed: w.parsed, reports: new BracketReports(w, source, w.parsed) }
  }
  return cache.reports?.reports(byte) === true
}

let cache: { source: string, parsed: DocumentNode | null, reports: BracketReports | null } =
  { source: '', parsed: null, reports: null }

class BracketReports {
  private readonly bytes: Uint8Array
  private readonly bareBytes: Uint8Array
  /** The offsets of the backslashes that the bare source leaves out, ascending. */
  private readonly slashes: number[] = []
  private readonly leaves: LeafReport[] = []

  constructor(w: PruneWriter, source: string, parsed: DocumentNode) {
    this.bytes = new TextEncoder().encode(source)
    for (let at = this.bytes.indexOf(ESCAPE_CODE); at >= 0; at = this.bytes.indexOf(ESCAPE_CODE, at + 2)) {
      if (isAsciiPunctuation(this.bytes[at + 1] ?? 0)) this.slashes.push(at)
    }
    const bare = source.replace(/\\([\s\S])/g, (escape, next: string) => (isAsciiPunctuation(next.charCodeAt(0)) ? next : escape))
    this.bareBytes = new TextEncoder().encode(bare)
    const bareLeaves = leafBlocks(parseChunk(w, bare).children)
    const leaves = leafBlocks(parsed.children)
    leaves.forEach((leaf, index) => {
      const other = leaves.length === bareLeaves.length ? bareLeaves[index] : undefined
      if (leaf.pos !== undefined) this.leaves.push({ from: leaf.pos.startOffset, to: leaf.pos.endOffset, ...this.compare(leaf, other) })
    })
  }

  reports(byte: number): boolean {
    const leaf = this.leaves[firstWhere(this.leaves.length, (at) => (this.leaves[at]?.to ?? Infinity) > byte)]
    if (leaf === undefined || leaf.from > byte) return false
    return leaf.all || leaf.opened.has(this.bareOffset(byte)) || (leaf.opened.size > 0 && !leaf.bareLeft)
  }

  private compare(leaf: Node, bare: Node | undefined): Pick<LeafReport, 'all' | 'opened' | 'bareLeft'> {
    const opened = new Set<number>()
    if (bare === undefined) return { all: true, opened, bareLeft: false }
    const held = new Set<string>()
    const counts = new Map<string, number>()
    let bareLeft = false
    for (const node of nodesBelow(leaf)) {
      if (node.type === 'text') bareLeft ||= this.holdsBareBracket(node)
      else {
        held.add(`${node.type} ${this.bareOffset(node.pos?.startOffset ?? 0)}`)
        counts.set(node.type, (counts.get(node.type) ?? 0) - 1)
      }
    }
    for (const node of nodesBelow(bare)) {
      const start = node.pos?.startOffset ?? -1
      if (node.type === 'text' || !this.opensOnBracket(start)) continue
      counts.set(node.type, (counts.get(node.type) ?? 0) + 1)
      if (!held.has(`${node.type} ${start}`)) opened.add(start)
    }
    return { all: [...counts.values()].some((count) => count > 0), opened, bareLeft }
  }

  /** Whether `[`, `^[` or `![` stands at `start` of the bare source. */
  private opensOnBracket(start: number): boolean {
    return start >= 0 && (this.bareBytes[start] === BRACKET_OPEN_CODE ||
      (this.bareBytes[start + 1] === BRACKET_OPEN_CODE && isBracketPrefixCode(this.bareBytes[start])))
  }

  private holdsBareBracket(text: TextNode): boolean {
    const end = text.pos?.endOffset ?? 0
    for (let at = text.pos?.startOffset ?? 0; at < end; at++) {
      if (this.bytes[at] === ESCAPE_CODE) at++
      else if (this.bytes[at] === BRACKET_OPEN_CODE) return true
    }
    return false
  }

  /** The place in the bare source of the offset `at` of the written one. */
  private bareOffset(at: number): number {
    return at - firstWhere(this.slashes.length, (index) => (this.slashes[index] ?? Infinity) >= at)
  }
}

/** The first of `count` ascending places for which `holds` is true, or `count`. */
function firstWhere(count: number, holds: (at: number) => boolean): number {
  let low = 0
  let high = count
  while (low < high) {
    const middle = (low + high) >>> 1
    if (holds(middle)) high = middle
    else low = middle + 1
  }
  return low
}

function* nodesBelow(root: Node): Generator<Node> {
  const pending = [...childNodes(root)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    yield node
    for (const child of childNodes(node)) pending.push(child)
  }
}
