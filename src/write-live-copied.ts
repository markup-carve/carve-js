// C2-W-117: the writer copies the source of an extension as the tree holds it. What stands in such a copy is none of the
// texts beside it, so it takes no backslash (write-live-text.ts).
import type { DocumentNode, Node } from './ast.ts'
import { forEachSlot, nodeAt } from './ast.ts'
import type { ExtensionSource } from './extensions/types.ts'
import { ByteCursor } from './positions.ts'
import { type CopyRange, copyRanges, type FormKind, holdsCopies } from './write-copied-ranges.ts'
import { type Construct, lettersOf, type Place, type Reported } from './write-live-constructs.ts'
import { sourceForm } from './write-source-places.ts'

/** The block source form of an extension, passed in because its module imports the writer. */
export type BlockSpelling = (source: ExtensionSource) => string | null

/** The authored source that the writer copies for `node`: it can hold constructs that no node of the tree stands for. */
function copiedSource(node: Node, spelling: BlockSpelling): string | null {
  if (node.type === 'citation_group') return node.raw
  if ((node.type !== 'inline_extension' && node.type !== 'block_extension') || node.source === undefined) return null
  return node.source.form === 'inline' ? sourceForm(node.source) : spelling(node.source)
}

/** The joined sources of inline neighbors, which read as one. */
export interface SourceRun {
  source: string
  /** Whether each of them is found in the written source. */
  isFound: boolean
}

/** The sources that the writer copies for nodes of a tree. */
export class CopiedSources {
  readonly all: SourceRun[] = []
  private last: Place | undefined
  private readonly spelling: BlockSpelling

  constructor(spelling: BlockSpelling) {
    this.spelling = spelling
  }

  /** Adds the source of the node at `place`, if it has one that is written. */
  add(place: Place, copies: Copies): boolean {
    const { node, above } = place
    const source = copiedSource(node, this.spelling)
    const isBlock = node.type === 'block_extension'
    const run = this.last !== undefined && this.last.above === above && !isBlock ? this.all.at(-1) : undefined
    this.last = source === null || isBlock ? undefined : place
    if (source === null) return false
    const isFound = copies.isFound(node)
    if (copies.isLost(node)) this.last = undefined
    else if (run === undefined) this.all.push({ source, isFound })
    else Object.assign(run, { source: run.source + source, isFound: run.isFound && isFound })
    return true
  }
}

function forEachNode(root: DocumentNode, visit: (node: Node) => void): void {
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    visit(node)
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, root.extensions)
  }
}

/** The nodes at the places `paths`. One that also stands elsewhere, where its source can be written, is none of them. */
export function leftOutOf(document: DocumentNode, paths: ReadonlySet<string> | undefined): ReadonlySet<Node> {
  const left = new Map<Node, number>()
  for (const path of paths ?? []) {
    const node = nodeAt(document, path)
    if (node?.type === 'inline_extension') left.set(node, (left.get(node) ?? 0) + 1)
  }
  if (left.size > 0) forEachNode(document, (node) => { if (left.has(node)) left.set(node, (left.get(node) ?? 0) - 1) })
  return new Set([...left].flatMap(([node, count]) => count === 0 ? [node] : []))
}

export function formKindOf(leftOut: ReadonlySet<Node>, isReported: (node: Node) => boolean): FormKind {
  return (node) => leftOut.has(node) ? 'lost' : isReported(node) ? 'reported' : 'form'
}

/** Where the inline extensions of `read` start in its source. */
function startsOf(read: DocumentNode, source: string): ReadonlySet<number> {
  const bytes: number[] = []
  forEachNode(read, (node) => {
    if (node.type === 'inline_extension' && node.pos !== undefined) bytes.push(node.pos.startOffset)
  })
  const cursor = new ByteCursor(source)
  return new Set(bytes.sort((a, b) => a - b).map((at) => cursor.stringOffset(at)))
}

/** Those of `copies` that stand in `source`, in its order: an extension reads back as one, a citation is always written. */
function standing(copies: readonly CopyRange[], read: DocumentNode, source: string): CopyRange[] {
  if (copies.length === 0) return []
  const starts = startsOf(read, source)
  return copies.filter(({ node, start }) => node.type === 'citation_group' || starts.has(start))
}

/** The citations and the inline extensions with a source that a tree holds, and which of them a written source holds. */
export class Copies {
  private readonly document: DocumentNode
  private readonly reported: Reported
  private readonly leftOut: ReadonlySet<Node>
  private readonly hasAny: boolean
  private readonly found: ReadonlySet<Node>
  /** The nodes that stand more than once in the tree, of which the source holds some. */
  private readonly partial = new Set<Node>()

  constructor(document: DocumentNode, reported: Reported, leftOut: ReadonlySet<Node>, source: string, read: DocumentNode) {
    this.document = document
    this.leftOut = leftOut
    this.reported = reported
    this.hasAny = holdsCopies(document)
    const left = new Map<Node, number>()
    for (const { node } of this.rangesIn(source, read)) left.set(node, (left.get(node) ?? 0) + 1)
    if (left.size > 0) forEachNode(document, (node) => { if (left.has(node)) left.set(node, (left.get(node) ?? 0) - 1) })
    for (const [node, count] of left) if (count < 0) this.partial.add(node)
    this.found = new Set([...left.keys()].filter((node) => !this.partial.has(node)))
  }

  /** Where the copies stand in `source`, which reads as `read`. */
  rangesIn(source: string, read: DocumentNode): readonly CopyRange[] {
    if (!this.hasAny) return []
    return standing(copyRanges(this.document, source, formKindOf(this.leftOut, (node) => this.reported.has(node))), read, source)
  }

  isFound(node: Node): boolean {
    return this.found.has(node)
  }

  /** Whether the writer put the fallback of the inline extension `node` in the place of its source. */
  isLost(node: Node): boolean {
    if (this.leftOut.has(node)) return true
    return node.type === 'inline_extension' && this.reported.has(node) && !this.found.has(node) && !this.partial.has(node)
  }
}

/** The constructs of `all` that stand in one of `ranges`, the copies in `source`. */
export function constructsIn(all: readonly Construct[], ranges: readonly CopyRange[], source: string): ReadonlySet<Construct> {
  const found = new Set<Construct>()
  if (ranges.length === 0) return found
  const cursor = new ByteCursor(source)
  const placed = all.flatMap((construct) => construct.node.pos === undefined ? [] : [{ construct, pos: construct.node.pos }])
  let next = 0
  let measured: CopyRange | undefined
  let byteEnd = 0
  for (const { construct, pos } of placed.sort((a, b) => a.pos.startOffset - b.pos.startOffset)) {
    const start = cursor.stringOffset(pos.startOffset)
    while ((ranges[next]?.end ?? Infinity) <= start) next++
    const range = ranges[next]
    if (range === undefined) break
    if (start < range.start) continue
    if (range !== measured) {
      measured = range
      byteEnd = cursor.byteOffset(range.end)
    }
    // The extension itself is the copy. Attributes that a text spells behind it belong to that text.
    const isCopy = start === range.start && construct.node.type === 'inline_extension' && construct.part !== 'attribute'
    if (isCopy || pos.endOffset <= byteEnd) found.add(construct)
  }
  return found
}

const CLOSERS: ReadonlyMap<string, string> = new Map([['](', ')'], ['][', ']'], ['{', '}']])

/** What stays of an inline source without the targets, keys, attributes and names in it. */
export function lettersOfSource(body: string): string {
  const openers = /\]\(|\]\[|\{|:[\w.-]+(?=\[)/gu
  // No opener is closed behind the last one of its closers, so that each closer is missed once.
  const missing = new Set<string>()
  let kept = ''
  let from = 0
  for (let match = openers.exec(body); match !== null; match = openers.exec(body)) {
    const closer = CLOSERS.get(match[0])
    let end = openers.lastIndex
    if (closer !== undefined) {
      if (missing.has(closer)) continue
      end = body.indexOf(closer, end) + 1
      if (end === 0) {
        missing.add(closer)
        continue
      }
    }
    kept += `${body.slice(from, match.index)} `
    from = end
    openers.lastIndex = end
  }
  return lettersOf(kept + body.slice(from))
}
