// C2-W-117: the writer copies the source of an extension as the tree holds it. What stands in such a copy is none of the
// texts beside it, so it takes no backslash (write-live-text.ts).
import type { DocumentNode, Node } from './ast.ts'
import { forEachSlot } from './ast.ts'
import type { ExtensionSource } from './extensions/types.ts'
import { ByteCursor, utf8Length } from './positions.ts'
import { type CopyRange, copyRanges, holdsCopies } from './write-copied-ranges.ts'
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

/** Where the inline extensions of `read` start in its source. */
function startsOf(read: DocumentNode, source: string): ReadonlySet<number> {
  const bytes: number[] = []
  const pending: Node[] = [read]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'inline_extension' && node.pos !== undefined) bytes.push(node.pos.startOffset)
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, read.extensions)
  }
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
  private readonly hasAny: boolean
  private readonly found: ReadonlySet<Node>

  constructor(document: DocumentNode, reported: Reported, source: string, read: DocumentNode) {
    this.document = document
    this.reported = reported
    this.hasAny = holdsCopies(document)
    this.found = new Set(this.rangesIn(source, read).map(({ node }) => node))
  }

  /** Where the copies stand in `source`, which reads as `read`. */
  rangesIn(source: string, read: DocumentNode): readonly CopyRange[] {
    if (!this.hasAny) return []
    return standing(copyRanges(this.document, source, (node) => this.reported.has(node)), read, source)
  }

  isFound(node: Node): boolean {
    return this.found.has(node)
  }

  /** Whether the writer put the fallback of the inline extension `node` in the place of its source. */
  isLost(node: Node): boolean {
    return node.type === 'inline_extension' && this.reported.has(node) && !this.found.has(node)
  }
}

/** The constructs of `all` that stand in one of `ranges`, the copies in `source`. */
export function constructsIn(all: readonly Construct[], ranges: readonly CopyRange[], source: string): ReadonlySet<Construct> {
  const found = new Set<Construct>()
  if (ranges.length === 0) return found
  const cursor = new ByteCursor(source)
  const placed = all.flatMap((construct) => construct.node.pos === undefined ? [] : [{ construct, pos: construct.node.pos }])
  let next = 0
  for (const { construct, pos } of placed.sort((a, b) => a.pos.startOffset - b.pos.startOffset)) {
    const start = cursor.stringOffset(pos.startOffset)
    while ((ranges[next]?.end ?? Infinity) <= start) next++
    const range = ranges[next]
    if (range === undefined) break
    if (start < range.start) continue
    // The extension itself is the copy. Attributes that a text spells behind it belong to that text.
    const isCopy = start === range.start && construct.node.type === 'inline_extension' && construct.part !== 'attribute'
    if (isCopy || pos.endOffset - pos.startOffset <= utf8Length(source.slice(start, range.end))) found.add(construct)
  }
  return found
}

/** What stays of an inline source without the targets, keys, attributes and names in it. */
export function lettersOfSource(body: string): string {
  return lettersOf(body.replaceAll(/\]\([^)]*\)|\]\[[^\]]*\]|\{[^}]*\}|:[\w.-]+(?=\[)/gu, ' '))
}
