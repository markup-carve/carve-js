// C2-W-117, C2-W-124: the blocks that a verbatim span over a blank line takes in, as a fence in it does.
import { nodeAtPointer } from './annotation-text.ts'
import { treeKey } from './ast-json.ts'
import { type DocumentNode, forEachSlot, isInlineParent, type Node } from './ast.ts'
import { joinBlankLines } from './write-code-span.ts'
import { append } from './append.ts'

/** What the source gives of the blocks beside the spans, by path. */
export interface BlockReadback {
  /** The blocks that hold no block and read back as they do without the spans. */
  held: ReadonlySet<string>
  /** The nodes above them. */
  above: ReadonlySet<string>
  /** The highest nodes of which no block reads back. */
  taken: ReadonlyMap<string, Node>
  /** The other verbatim spans with a line feed whose value is lost. */
  broken: ReadonlyMap<string, number>
}

/** A written source and its tree. */
export interface Readback {
  source: string
  tree: DocumentNode
}

const NOTHING = { held: new Set<string>(), above: new Set<string>(), taken: new Map<string, Node>() }

export const lineFeeds = (text: string): number => text.split('\n').length - 1

/** The lines that the `spans` add to each node above one of them, by path. */
function addedLines(spans: ReadonlyMap<string, number>): Map<string, number> {
  const lines = new Map([['', 0]])
  for (const [path, added] of spans) {
    for (let at = path; at !== '';) {
      at = at.slice(0, at.lastIndexOf('/'))
      lines.set(at, (lines.get(at) ?? 0) + added)
    }
  }
  return lines
}

function childBlocks(node: Node): readonly Node[] {
  let blocks: readonly Node[] = []
  if (node.type === 'table' || isInlineParent(node)) return blocks
  forEachSlot(node, (children, step) => { if (step === 'children') blocks = children })
  return blocks
}

/** The blocks of `tree` by type and first line. No two blocks of one type that hold no block start on one line. */
function blocksByLine(tree: DocumentNode): Map<string, Node> {
  const blocks = new Map<string, Node>()
  const pending: Node[] = [tree]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childBlocks(node)
    if (children.length === 0 && node.pos !== undefined) blocks.set(`${node.type} ${node.pos.startLine}`, node)
    for (const child of children) pending.push(child)
  }
  return blocks
}

/** Whether `node` has no content, so that no source holds it. */
function isEmpty(node: Node): boolean {
  return (node.type === 'paragraph' || node.type === 'heading') &&
    node.children.every((child) => child.type === 'soft_break' || (child.type === 'text' && child.value === ''))
}

/** Whether `a` and `b`, which hold no block, are equal but for the text that the write without the spans can shorten. */
function isSameLeaf(a: Node, b: Node): boolean {
  return a.type === b.type && (treeKey(a) === treeKey(b) || shortKey(a) === shortKey(b))
}

/** The places in `many` where the types of `few` stand in order, each the first that fits, or none. */
function places(few: readonly Node[], many: readonly Node[]): number[] {
  let from = 0
  const found = few.map(({ type }) => {
    while (from < many.length && many[from]?.type !== type) from++
    return from++
  })
  return found.at(-1) === undefined || from > many.length ? [] : found
}

/**
 * The part of `parts` that each of `nodes` reads back as. Where a node gives no part or more than one, equal blocks at
 * both ends are paired, and between them the nodes whose order leaves one choice.
 */
function pairs(nodes: readonly Node[], parts: readonly Node[]): Map<Node, Node> {
  const paired = new Map<Node, Node>()
  const pair = (node: Node | undefined, part: Node | undefined): void => {
    if (node !== undefined && node.type === part?.type) paired.set(node, part)
  }
  if (nodes.length === parts.length) {
    nodes.forEach((node, at) => pair(node, parts[at]))
    return paired
  }
  const isSame = (node: Node | undefined, part: Node | undefined): boolean => node !== undefined && part !== undefined &&
    childBlocks(node).length === 0 && isSameLeaf(node, part)
  const shorter = Math.min(nodes.length, parts.length)
  let start = 0
  while (start < shorter && isSame(nodes[start], parts[start])) pair(nodes[start], parts[start++])
  let end = 0
  while (end < shorter - start && isSame(nodes.at(-1 - end), parts.at(-1 - end))) pair(nodes.at(-1 - end), parts.at(-1 - end++))
  const [left, read] = [nodes.slice(start, nodes.length - end), parts.slice(start, parts.length - end)]
  const isFewer = left.length < read.length
  const [few, many] = isFewer ? [left, read] : [read, left]
  const last = places([...few].reverse(), [...many].reverse()).reverse()
  places(few, many).forEach((place, at) => {
    const node = few[at]
    // Of a node that reads back as two, the first one has its first block.
    const isSplit = isFewer && node !== undefined && childBlocks(node).length > 0
    if (!isSplit && many.length - 1 - (last[at] ?? 0) !== place) return
    if (isFewer) pair(node, many[place])
    else pair(many[place], few[at])
  })
  return paired
}

/** The key of `node` with only the ends of each long text, which the write without the spans can shorten. */
function shortKey(node: Node): string {
  const copy = structuredClone(node)
  const pending: Node[] = [copy]
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (at.type === 'text' && at.value.length > 64) at.value = at.value.slice(0, 32) + at.value.slice(-32)
    forEachSlot(at, (children) => append(pending, children))
  }
  return treeKey(copy)
}

/**
 * Reads where each block stands from the write without the spans, whose source has the same lines but those of the spans.
 */
class TakenBlocks {
  private readonly held = new Set<string>()
  private readonly above = new Set<string>()
  private readonly taken = new Map<string, Node>()
  private readonly blocks: ReadonlyMap<string, Node>
  private readonly lines: ReadonlyMap<string, number>
  private readonly lost: ReadonlySet<string>
  /** The lines that the spans before the current block add. */
  private added: number

  constructor(tree: DocumentNode, lines: ReadonlyMap<string, number>, lost: ReadonlySet<string>, start: number) {
    this.added = start
    this.blocks = blocksByLine(tree)
    this.lines = lines
    this.lost = lost
  }

  read(document: DocumentNode, control: DocumentNode): Omit<BlockReadback, 'broken'> {
    this.visit(document, control, '')
    return { held: this.held, above: this.above, taken: this.taken }
  }

  /** Whether no block of `node`, which stands at `path` and reads back as `read` without the spans, reads back. */
  private visit(node: Node, read: Node | undefined, path: string): boolean {
    const children = childBlocks(node)
    if (children.length === 0) return this.visitBlock(node, read, path)
    const steps = children.map((_, at) => `${path}/children/${at}`)
    const reads = read === undefined ? [] : childBlocks(read)
    const isEach = children.filter((child) => !isEmpty(child)).length === reads.length
    const parts = pairs(children.filter((child, at) => !isEmpty(child) && (isEach || !this.lost.has(steps[at] ?? ''))), reads)
    const before = this.added
    const gone = children.map((child, at) => {
      const step = steps[at] ?? ''
      return [step, child, this.visit(child, parts.get(child), step)] as const
    })
    // The caption of a block stands behind its children.
    this.added = before + (this.lines.get(path) ?? 0)
    if (gone.every(([, , lost]) => lost)) return true
    if (steps.some((step) => this.held.has(step) || this.above.has(step))) this.above.add(path)
    for (const [step, child, lost] of gone) if (lost) this.taken.set(step, child)
    return false
  }

  private visitBlock(node: Node, read: Node | undefined, path: string): boolean {
    const own = this.lines.get(path)
    const line = read?.pos?.startLine
    const at = line === undefined ? undefined : line + this.added
    this.added += own ?? 0
    if (read === undefined || at === undefined || own !== undefined) return false
    const block = this.blocks.get(`${node.type} ${at}`)
    const held = block !== undefined && isSameLeaf(block, read)
    if (held) this.held.add(path)
    return !held
  }
}

/** Whether the source of the node at `path` has no line of its own: in a title, a table cell or an unwritten caption. */
function isOnOneLine(document: DocumentNode, path: string): boolean {
  if (path.includes('/title/') || path.includes('/short/')) return true
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
    if (nodeAtPointer(document, path.slice(0, at))?.type === 'table_cell') return true
  }
  return false
}

const blankStart = (source: string): number => /^\n*/u.exec(source)?.[0].length ?? 0

/** The other verbatim spans with a line feed whose value is lost, which the write without the spans has on one line. */
function brokenSpans(document: DocumentNode, named: ReadonlySet<string | undefined>): Map<string, number> {
  const broken = new Map<string, number>()
  for (const path of named) {
    const at = path?.replace(/\/value$/u, '') ?? ''
    const node = nodeAtPointer(document, at)
    if ((node?.type === 'code' || node?.type === 'literal_inline' || node?.type === 'math') && node.value.includes('\n') &&
      !isOnOneLine(document, at)) broken.set(at, lineFeeds(node.type === 'code' ? joinBlankLines(node.value) : node.value))
  }
  return broken
}

/**
 * Compares the blocks of `document` in `written` with those in `control`, the write with a word in the place of each of
 * the `spans`, which has no block at the paths `lost`. A span whose value is one of the losses `named` can be written on
 * one line. A source with other lines tells nothing.
 */
export function readBlocks(document: DocumentNode, written: Readback, control: Readback, spans: ReadonlyMap<string, number>,
  lost: ReadonlySet<string>, named: ReadonlySet<string | undefined>): BlockReadback {
  const start = blankStart(written.source) - blankStart(control.source)
  const added = lineFeeds(written.source) - lineFeeds(control.source) - start
  const apart = new Map([...spans].map(([path, lines]) => [path, isOnOneLine(document, path) ? 0 : lines]))
  const joined = new Map([...apart].map(([path, lines]) => [path, named.has(`${path}/value`) ? 0 : lines]))
  const broken = brokenSpans(document, named)
  for (const each of [apart, joined, new Map([...broken, ...apart])]) {
    const lines = addedLines(each)
    if (lines.get('') === added) return { ...new TakenBlocks(written.tree, lines, lost, start).read(document, control.tree), broken }
  }
  return { ...NOTHING, broken }
}
