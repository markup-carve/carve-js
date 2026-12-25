// C2-W-059, C2-B-135: in a line of a line block `%%` is text, so a line comment has no spelling there. It is left out
// before the write, so the nodes beside it are written as in a tree without it. Only the comments that end a line with
// other content in a container stay, which the writer keeps as lazy lines (C2-B-024).
import { pushAll, spliceAll } from './arrays.ts'
import { childNodes, type DocumentNode, forEachSlot, isQualifiedExtension, type Node, nodeAt, type TextNode } from './ast.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { isLineComment } from './write-authored-content.ts'
import { MovedLists } from './write-moved-lists.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { holdsNothing } from './write-pairs.ts'
import { isWrittenSlot, withoutSource } from './write-source-places.ts'
import { lossOf } from './write-state.ts'
import { MARK } from './write-tables.ts'
import { NO_BREAK_SPACE, trimmedEnd } from './write-trim.ts'
import { unhostedLosses } from './write-unhosted-fields.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

/** The containers whose lines have a prefix, so that a line without it is not theirs. */
const PREFIXED: ReadonlySet<string> = new Set(['block_quote', 'list_item', 'definition_description', 'footnote'])

/** Whether `node` is a text of blanks alone, which the end of a line drops (C2-W-151). */
function isBlank(node: Node): boolean {
  return node.type === 'text' && trimmedEnd(node.value) === 0
}

/** Whether `node` holds comments and empty texts alone, also inside small caps. */
function isBare(node: Node): boolean {
  return isLineComment(node) || (node.type === 'small_caps' ? node.children.every(isBare) : holdsNothing(node))
}

/**
 * Whether nothing is left to write of `node` at the end of a line without its comments: a blank, a mark without content
 * (C2-W-116), or unmarked nodes of such.
 */
function writesNothing(node: Node): boolean {
  if (isLineComment(node) || isBlank(node)) return true
  if (isUnmarked(node)) return writtenLists(node).every(([nodes]) => nodes.every(writesNothing))
  return Object.hasOwn(MARK, node.type) && childNodes(node).every(isBare)
}

/** Where the comments, the blanks and the nodes without a source that end `nodes` start. */
function contentEnd(nodes: readonly Node[]): number {
  let end = nodes.length
  for (let last = nodes[end - 1]; last !== undefined && writesNothing(last); last = nodes[end - 1]) end--
  return end
}

/** Whether the content of the line `nodes` ends in a hard break, whose backslash then ends the source line. */
function endsInBreak(nodes: readonly Node[]): boolean {
  return nodes[contentEnd(nodes) - 1]?.type === 'hard_break'
}

/** Whether the line `nodes` holds comments and nothing else but empty texts, which are no loss of their own there. */
function isEmptied(nodes: readonly Node[]): boolean {
  return nodes.some(isLineComment) && nodes.every((node) => isLineComment(node) || (node.type === 'text' && node.value === ''))
}

type Slot = readonly [nodes: readonly Node[], step: string]

/** The lists below `node` that are written where it stands. The source of an extension stands for all of it. */
function writtenLists(node: Node): Slot[] {
  // C2-W-012: a caption and a cell hold the text of a block, not the block.
  if (node.type === 'table') return []
  const extension = isQualifiedExtension(node) ? node : null
  if (extension?.source !== undefined) return []
  const lists: Slot[] = []
  forEachSlot(node, (nodes, step, single) => {
    const written = extension === null ? isWrittenSlot(node, step) : step === (extension.fallback === undefined ? 'children' : 'fallback')
    if (written && !single) lists.push([nodes, step])
  })
  return lists
}

/** C2-A-175: whether `node` is written as its content alone, so a comment at its end ends the line. */
function isUnmarked(node: Node): boolean {
  return node.type === 'small_caps' || (node.type === 'inline_extension' && isQualifiedExtension(node) && node.source === undefined)
}

/**
 * Whether `nodes` end in a blank or a no-break space inside or before an unmarked node or behind a hard break, where the
 * writer does not see the line end. `seen` tells whether they stand at such a place.
 */
function endsInBlank(nodes: readonly Node[], seen: boolean): boolean {
  for (const node of [...nodes].reverse()) {
    if (seen && (node.type === 'non_breaking_space' || isBlank(node) ||
      (node.type === 'text' && trimmedEnd(node.value) < node.value.length))) return true
    if (isUnmarked(node)) {
      seen = true
      if (writtenLists(node).some(([inner]) => endsInBlank(inner, true))) return true
    }
    if (!writesNothing(node)) return false
  }
  return false
}

/** Where the comments start that the writer keeps at the end of the line `nodes`, or its end where the line changes. */
function lazyStart(nodes: readonly Node[]): number {
  const end = contentEnd(nodes)
  let start = nodes.length
  while (start > 0 && isLineComment(nodes[start - 1])) start--
  return end > 0 && !nodes.slice(end, start).some(isLineComment) && !endsInBlank(nodes, endsInBreak(nodes)) ? start : nodes.length
}

/** Whether a line of a line block below `node` holds a comment that does not stay where it stands. */
function holdsComment(node: Node, inContainer = false, inLine = false): boolean {
  const inside = inLine || node.type === 'line'
  const contained = inContainer || PREFIXED.has(node.type)
  return writtenLists(node).some(([nodes]) => {
    const end = node.type === 'line' && contained ? lazyStart(nodes) : nodes.length
    return nodes.some((child, at) => (inside && at < end && isLineComment(child)) || holdsComment(child, contained, inside))
  })
}

/** A node with the step that leads to it in the source tree. */
type Kept = readonly [node: Node, step: string]

interface LineEnd {
  readonly end: number
  readonly seen: boolean
  /** The path of the first comment that stays as a lazy line. */
  readonly comment: string
}

/** Whether `path` stands before `other` in one line. */
function isBefore(path: string, other: string): boolean {
  const steps = other.split('/')
  const parts = path.split('/')
  const at = parts.findIndex((part, index) => part !== steps[index])
  return Number(parts[at]) < Number(steps[at])
}

/** `nodes` to write to. The copy of a tree owns its lists. */
function owned(nodes: readonly Node[]): Node[] {
  return nodes as Node[]
}

/** A copy of a tree without the line comments in the lines of its line blocks that no lazy line can hold. */
class LineBlockComments {
  readonly document: DocumentNode
  private readonly lists = new MovedLists()
  private readonly source: DocumentNode
  /** The paths in the source tree of the comments that are left out, and of the no-break spaces that are written as U+00A0. */
  private readonly lost = new Set<string>()
  /** The paths of the blanks that are taken out behind such a comment or before a lazy one. */
  private readonly blanks = new Set<string>()
  /** The paths of the texts whose blanks end a line in front of a lazy one. */
  private readonly trimmed = new Set<string>()

  private constructor(source: DocumentNode) {
    this.source = source
    this.document = copySlotTree(source)
    this.blocks(this.document, '', false)
  }

  /** The copy of `document`, or null where no comment is left out. */
  static of(document: DocumentNode): LineBlockComments | null {
    return holdsComment(document) ? new LineBlockComments(document) : null
  }

  private blocks(node: Node, path: string, inContainer: boolean): void {
    const contained = inContainer || PREFIXED.has(node.type)
    for (const [nodes, step] of writtenLists(node)) {
      const slot = `${path}/${step}`
      if (node.type === 'line') this.line(nodes, slot, contained)
      else nodes.forEach((child, at) => { this.blocks(child, `${slot}/${at}`, contained) })
    }
  }

  private line(nodes: readonly Node[], slot: string, contained: boolean): void {
    if (isEmptied(nodes)) {
      nodes.forEach((child, at) => { (isLineComment(child) ? this.lost : this.blanks).add(`${slot}/${at}`) })
      this.replace(nodes, slot, [])
      return
    }
    const [kept, late] = this.content(nodes, slot, contained && contentEnd(nodes) > 0)
    this.replace(nodes, slot, [...kept, ...late])
    const [first] = late
    if (first !== undefined) this.trimEnd(nodes, slot, { end: kept.length, seen: endsInBreak(nodes), comment: `${slot}/${first[1]}` })
  }

  /** What stays of `nodes`, and apart from it the comments at its end where they are `lazy` lines. */
  private content(nodes: readonly Node[], slot: string, lazy: boolean): [kept: Kept[], late: Kept[]] {
    const end = lazy ? contentEnd(nodes) : nodes.length
    const kept: Kept[] = []
    const late: Kept[] = []
    nodes.forEach((node, at) => {
      if (isLineComment(node)) {
        if (at < end) this.lost.add(`${slot}/${at}`)
        else late.push([node, `${at}`])
      } else if (at >= end && late.length > 0 && isBlank(node)) this.blanks.add(`${slot}/${at}`)
      else {
        kept.push([node, `${at}`])
        for (const [comment, step] of this.inside(node, `${slot}/${at}`, lazy && at >= end - 1)) late.push([comment, `${at}/${step}`])
      }
    })
    return [kept, late]
  }

  /**
   * Takes the blanks that end the first `end` of `nodes` in front of a lazy line, where the writer does not see the line end
   * (`seen`). C2-W-022: a no-break space there becomes U+00A0. Returns whether nothing is written for the nodes.
   */
  private trimEnd(nodes: readonly Node[], slot: string, line: LineEnd): boolean {
    const emptied = new Set<number>()
    const isEmpty = this.trimNodes(nodes, slot, line, emptied)
    if (emptied.size > 0) this.drop(nodes, slot, emptied)
    return isEmpty
  }

  /** `trimEnd`, which adds the index of each text that it emptied to `emptied`. */
  private trimNodes(nodes: readonly Node[], slot: string, { end, seen, comment }: LineEnd, emptied: Set<number>): boolean {
    const steps = this.lists.stepsOf(nodes)
    for (let at = end - 1; at >= 0; at--) {
      const node = nodes[at]!
      const path = `${slot}/${steps?.[at] ?? at}`
      if (seen && node.type === 'non_breaking_space') {
        this.lost.add(path)
        spliceAll(owned(nodes), at, 1, [{ ...node, type: 'text', value: NO_BREAK_SPACE }])
        return false
      }
      if (seen && node.type === 'text' && this.trim(node, path, comment)) emptied.add(at)
      if (isUnmarked(node)) {
        seen = true
        if (!this.trimInside(node, path, comment)) return false
      } else if (!writesNothing(node)) return false
    }
    return true
  }

  /** Takes the blanks that end `text`. They are a loss of its value before the first lazy `comment`. Returns whether it is empty. */
  private trim(text: TextNode, path: string, comment: string): boolean {
    const value = text.value.slice(0, trimmedEnd(text.value))
    if (value !== text.value && isBefore(path, comment)) this.trimmed.add(path)
    text.value = value
    return value === ''
  }

  /** `trimEnd` for the lists of the unmarked `node`. */
  private trimInside(node: Node, path: string, comment: string): boolean {
    return writtenLists(node).every(([nodes, step]) => this.trimEnd(nodes, `${path}/${step}`, { end: nodes.length, seen: true, comment }))
  }

  /** Takes the empty texts at the indexes `emptied` out: behind a hard break one of them would start a line. */
  private drop(nodes: readonly Node[], slot: string, emptied: ReadonlySet<number>): void {
    const steps = this.lists.stepsOf(nodes)
    const kept = nodes.map((node, at): Kept => [node, steps?.[at] ?? `${at}`])
    for (const at of emptied) this.blanks.add(`${slot}/${steps?.[at] ?? at}`)
    this.replace(nodes, slot, kept.filter((_, at) => !emptied.has(at)))
  }

  /** Reads the lists of `node`. Returns the comments at the end of an unmarked one, which move behind it. */
  private inside(node: Node, path: string, lazy: boolean): Kept[] {
    return writtenLists(node).flatMap(([nodes, step]) => {
      const [kept, late] = this.content(nodes, `${path}/${step}`, lazy && isUnmarked(node))
      this.replace(nodes, `${path}/${step}`, kept)
      return late.map(([comment, below]): Kept => [comment, `${step}/${below}`])
    })
  }

  private replace(nodes: readonly Node[], slot: string, kept: readonly Kept[]): void {
    if (kept.length === nodes.length && kept.every(([node], at) => node === nodes[at])) return
    spliceAll(owned(nodes), 0, nodes.length, kept.map(([node]) => node))
    this.lists.add(nodes, slot, kept.map(([, step]) => step))
  }

  /** `options` with the layout facts at the paths of the copy. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    return this.lists.options(options)
  }

  /** `diagnostics` of the copy at the paths of the source tree, with the loss of each comment. */
  losses(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    const fields = new Set<string>()
    for (const entry of diagnostics) {
      if (entry.path === undefined) continue
      entry.path = this.lists.sourcePath(this.document, entry.path)
      if (entry.code === 'field-unspellable') fields.add(entry.path)
    }
    const lost: Diagnostic[] = []
    walkPlaces(this.source, (frame, ordinal) => {
      const isText = frame.node.type === 'text'
      if (!isText && !isLineComment(frame.node) && frame.node.type !== 'non_breaking_space') return
      const place = placeOf(frame, ordinal)
      if (this.blanks.has(place.pointer)) pushAll(lost, unhostedLosses(frame.node, place))
      if (!(isText ? this.trimmed : this.lost).has(place.pointer) || fields.has(`${place.pointer}/value`)) return
      const entry = lossOf(frame.node, isText ? 'value' : null)
      placeAt(entry, frame.node, place, isText ? '/value' : '')
      lost.push(entry)
    })
    return inDocumentOrder(this.source, [...diagnostics, ...lost])
  }
}

/**
 * Whether `path` leads to an extension in `document` whose source hides comments in the lines of its fallback, or whose
 * fallback writes nothing, so that a comment `left` out before it can end the line.
 */
function hidesComments(document: DocumentNode, path: string, left: boolean): boolean {
  const node = nodeAt(document, path)
  if ((node?.type !== 'block_extension' && node?.type !== 'inline_extension') || node.source === undefined) return false
  const fallback = withoutSource(node)
  return node.type === 'block_extension' ? holdsComment(fallback) : left && writesNothing(fallback)
}

/** A copy of `document` in which the extensions at `paths` have no source. */
function withoutSources(document: DocumentNode, paths: readonly string[]): DocumentNode {
  const copy = copySlotTree(document)
  for (const path of paths) {
    const node = nodeAt(copy, path)
    if (node?.type === 'block_extension' || node?.type === 'inline_extension') delete node.source
  }
  return copy
}

/** Writes `document` with `write`, without the line comments that its line blocks cannot hold. Each of them is a loss. */
export function withoutLineComments<T extends { output: WriteOutput }>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const lines = LineBlockComments.of(document)
  let written = write(lines?.document ?? document, lines === null ? options : lines.options(options))
  if (lines !== null) written = { ...written, output: { ...written.output, diagnostics: lines.losses(written.output.diagnostics) } }
  // C2-X-023: a source that does not read back gives way to the fallback, which may hold comments or write nothing.
  const refused = written.output.diagnostics.flatMap(({ code, path }) =>
    code === 'structure-unspellable' && path !== undefined && hidesComments(document, path, lines !== null) ? [path] : [])
  return refused.length === 0 ? written : withoutLineComments(withoutSources(document, refused), options, write)
}
