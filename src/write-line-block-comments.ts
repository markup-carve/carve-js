// C2-W-059, C2-B-135: in a line of a line block `%%` is text, so a line comment has no spelling there. It is left out
// before the write, so the nodes beside it are written as in a tree without it. Only the comments that end a line with
// other content in a container stay, which the writer keeps as lazy lines (C2-B-024).
import { pushAll, spliceAll } from './arrays.ts'
import { type DocumentNode, forEachSlot, isQualifiedExtension, type Node, type TextNode } from './ast.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { isLineComment } from './write-authored-content.ts'
import { MovedLists } from './write-moved-lists.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { lossOf } from './write-state.ts'
import { isPlainText, trimmedEnd } from './write-trim.ts'
import { unhostedLosses } from './write-unhosted-fields.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

/** The containers whose lines have a prefix, so that a line without it is not theirs. */
const PREFIXED: ReadonlySet<string> = new Set(['block_quote', 'list_item', 'definition_description', 'footnote'])

/** Whether `node` is a text of blanks alone, which the end of a line drops (C2-W-151). */
function isBlank(node: Node | undefined): boolean {
  return node?.type === 'text' && trimmedEnd(node.value) === 0
}

function isEmptyText(node: Node | undefined): boolean {
  return isPlainText(node) && node.value === ''
}

/** Where the comments and blanks that end `nodes` start. */
function contentEnd(nodes: readonly Node[]): number {
  let end = nodes.length
  while (end > 0 && (isLineComment(nodes[end - 1]) || isBlank(nodes[end - 1]))) end--
  return end
}

/** Whether the line `nodes` holds comments and nothing else but empty texts, which are no loss of their own there. */
function isEmptied(nodes: readonly Node[]): boolean {
  return nodes.some(isLineComment) && nodes.every((node) => isLineComment(node) || isEmptyText(node))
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
  return node.type === 'small_caps' || (node.type === 'inline_extension' && isQualifiedExtension(node))
}

/** Whether `node` is unmarked and ends in a blank. */
function endsInBlank(node: Node | undefined): boolean {
  if (node === undefined || !isUnmarked(node)) return false
  return writtenLists(node).some(([nodes]) => {
    let end = nodes.length
    while (end > 0 && isEmptyText(nodes[end - 1])) end--
    const last = nodes[end - 1]
    return isPlainText(last) ? trimmedEnd(last.value) < last.value.length : endsInBlank(last)
  })
}

/** Where the comments start that the writer keeps at the end of the line `nodes`, or its end where the line changes. */
function lazyStart(nodes: readonly Node[]): number {
  const end = contentEnd(nodes)
  let start = nodes.length
  while (start > 0 && isLineComment(nodes[start - 1])) start--
  return end > 0 && !nodes.slice(end, start).some(isLineComment) && !endsInBlank(nodes[end - 1]) ? start : nodes.length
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

/** A copy of a tree without the line comments in the lines of its line blocks that no lazy line can hold. */
class LineBlockComments {
  readonly document: DocumentNode
  private readonly lists = new MovedLists()
  private readonly source: DocumentNode
  /** The paths of the comments in the source tree. */
  private readonly comments = new Set<string>()
  /** The paths of the blanks behind such a comment. */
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
      if (node.type === 'line') {
        const end = contained ? contentEnd(nodes) : 0
        const [kept, late] = this.content(nodes, slot, end > 0)
        const last = nodes[end - 1]
        if (last !== undefined && late.length > 0) this.trimInside(last, `${slot}/${end - 1}`)
        this.replace(nodes, slot, isEmptied(nodes) ? [] : [...kept, ...late])
      } else nodes.forEach((child, at) => { this.blocks(child, `${slot}/${at}`, contained) })
    }
  }

  /** What stays of `nodes`, and apart from it the comments at its end where they are `lazy` lines. */
  private content(nodes: readonly Node[], slot: string, lazy: boolean): [kept: Kept[], late: Kept[]] {
    const end = lazy ? contentEnd(nodes) : nodes.length
    const kept: Kept[] = []
    const late: Kept[] = []
    nodes.forEach((node, at) => {
      if (isLineComment(node)) {
        if (at < end) this.comments.add(`${slot}/${at}`)
        else late.push([node, `${at}`])
      } else if (at < end || late.length === 0) {
        kept.push([node, `${at}`])
        for (const [comment, step] of this.inside(node, `${slot}/${at}`, lazy && at === end - 1)) late.push([comment, `${at}/${step}`])
      } else this.blanks.add(`${slot}/${at}`)
    })
    return [kept, late]
  }

  /** Takes the blanks that end `node`, if it is unmarked, in front of a lazy line. */
  private trimInside(node: Node, path: string): void {
    if (!isUnmarked(node)) return
    for (const [nodes, step] of writtenLists(node)) {
      const steps = this.lists.stepsOf(nodes)
      for (let at = nodes.length - 1; at >= 0; at--) {
        const inner = nodes[at]
        const below = `${path}/${step}/${steps?.[at] ?? at}`
        if (inner !== undefined && isUnmarked(inner)) this.trimInside(inner, below)
        if (!isPlainText(inner) || !this.trim(inner, below)) break
      }
    }
  }

  /** Takes the blanks that end `text`, which are lost there. Returns whether nothing of it is left. */
  private trim(text: TextNode, path: string): boolean {
    const value = text.value.slice(0, trimmedEnd(text.value))
    if (value !== text.value) this.trimmed.add(path)
    text.value = value
    return value === ''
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
    // The copy owns its lists.
    spliceAll(nodes as Node[], 0, nodes.length, kept.map(([node]) => node))
    this.lists.add(nodes, slot, kept.map(([, step]) => step))
  }

  /** `options` with the layout facts at the paths of the copy. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    return this.lists.options(options)
  }

  /** `diagnostics` of the copy at the paths of the source tree, with the loss of each comment. */
  losses(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    for (const entry of diagnostics) {
      if (entry.path !== undefined) entry.path = this.lists.sourcePath(this.document, entry.path)
    }
    const lost: Diagnostic[] = []
    walkPlaces(this.source, (frame, ordinal) => {
      const isComment = isLineComment(frame.node)
      if (!isComment && frame.node.type !== 'text') return
      const place = placeOf(frame, ordinal)
      if (this.blanks.has(place.pointer)) pushAll(lost, unhostedLosses(frame.node, place))
      if (!(isComment ? this.comments : this.trimmed).has(place.pointer)) return
      const entry = lossOf(frame.node, isComment ? null : 'value')
      placeAt(entry, frame.node, place, isComment ? '' : '/value')
      lost.push(entry)
    })
    return inDocumentOrder(this.source, [...lost, ...diagnostics])
  }
}

/** Writes `document` with `write`, without the line comments that its line blocks cannot hold. Each of them is a loss. */
export function withoutLineComments<T extends { output: WriteOutput }>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const lines = LineBlockComments.of(document)
  if (lines === null) return write(document, options)
  const written = write(lines.document, lines.options(options))
  return { ...written, output: { ...written.output, diagnostics: lines.losses(written.output.diagnostics) } }
}
