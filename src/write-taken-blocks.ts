// C2-W-117, C2-W-124: the blocks that a verbatim span over a blank line takes in, as a fence in it does.
import { nodeAtPointer } from './annotation-text.ts'
import { treeKey } from './ast-json.ts'
import { type DocumentNode, forEachSlot, isInlineParent, type Node } from './ast.ts'

/** What the source gives of the blocks beside the spans, by path. */
export interface BlockReadback {
  /** The blocks that hold no block and read back as they do without the spans. */
  held: ReadonlySet<string>
  /** The nodes above them. */
  above: ReadonlySet<string>
  /** The highest nodes of which no block reads back. */
  taken: ReadonlyMap<string, Node>
}

/** A written source and its tree. */
export interface Readback {
  source: string
  tree: DocumentNode
}

const NOTHING: BlockReadback = { held: new Set(), above: new Set(), taken: new Map() }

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
  private added = 0

  constructor(tree: DocumentNode, lines: ReadonlyMap<string, number>, lost: ReadonlySet<string>) {
    this.blocks = blocksByLine(tree)
    this.lines = lines
    this.lost = lost
  }

  read(document: DocumentNode, control: DocumentNode): BlockReadback {
    this.visit(document, control, '')
    return { held: this.held, above: this.above, taken: this.taken }
  }

  /** Whether no block of `node`, which stands at `path` and reads back as `read` without the spans, reads back. */
  private visit(node: Node, read: Node | undefined, path: string): boolean {
    const children = childBlocks(node)
    if (children.length === 0) return this.visitBlock(node, read, path)
    const steps = children.map((_, at) => `${path}/children/${at}`)
    const standing = steps.filter((step) => !this.lost.has(step))
    const parts = read === undefined ? [] : childBlocks(read)
    const same = standing.length === parts.length
    const readAt = new Map(standing.map((step, at) => [step, same ? parts[at] : undefined]))
    const before = this.added
    const gone = children.map((child, at) => {
      const step = steps[at] ?? ''
      const part = readAt.get(step)
      return [step, child, this.visit(child, part?.type === child.type ? part : undefined, step)] as const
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
    // The write without the spans can shorten a text of the tree, which then reads back as the tree holds it.
    const held = block !== undefined && [treeKey(read), treeKey(node)].includes(treeKey(block))
    if (held) this.held.add(path)
    return !held
  }
}

/** Whether the node at `path` stands in a title or a table cell, whose source is one line. */
function isOnOneLine(document: DocumentNode, path: string): boolean {
  if (path.includes('/title/')) return true
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
    if (nodeAtPointer(document, path.slice(0, at))?.type === 'table_cell') return true
  }
  return false
}

/**
 * Compares the blocks of `document` in `written` with those in `control`, the write with a word in the place of each of
 * the `spans`, which has no block at the paths `lost`. A span whose value is one of the losses `named` can be written on
 * one line. A source with other lines tells nothing.
 */
export function readBlocks(document: DocumentNode, written: Readback, control: Readback, spans: ReadonlyMap<string, number>,
  lost: ReadonlySet<string>, named: ReadonlySet<string | undefined>): BlockReadback {
  const added = lineFeeds(written.source) - lineFeeds(control.source)
  const apart = new Map([...spans].map(([path, lines]) => [path, isOnOneLine(document, path) ? 0 : lines]))
  const joined = new Map([...apart].map(([path, lines]) => [path, named.has(`${path}/value`) ? 0 : lines]))
  for (const each of [apart, joined]) {
    const lines = addedLines(each)
    if (lines.get('') === added) return new TakenBlocks(written.tree, lines, lost).read(document, control.tree)
  }
  return NOTHING
}
