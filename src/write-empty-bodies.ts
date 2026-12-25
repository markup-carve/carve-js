// C2-W-057: an item, a description or a term without content is written as its marker and an empty line comment. The comment
// stands in for the content before the write, so the read-back compares the list around it as it is written.
import {
  type Block, type CommentNode, type DefinitionDescriptionNode, type DefinitionTermNode, type DocumentNode, forEachSlot,
  isQualifiedExtension, type ListItemNode, type Node, nodeAt, type ParagraphNode,
} from './ast.ts'
import { type Diagnostic, inDocumentOrder, type Place, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { spliceAll } from './arrays.ts'
import { MovedLists, owned } from './write-moved-lists.ts'
import { omittedPair } from './write-pairs.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { isWrittenSlot, withoutSources } from './write-source-places.ts'
import { lossOf } from './write-state.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

type Host = ListItemNode | DefinitionDescriptionNode | DefinitionTermNode

const LINE_BLANKS = /^[ \t\n]*$/u
const BLANKS = /^[ \t]*$/u
/** The fields of a paragraph that is reported by what it holds. */
const PLAIN_FIELDS: ReadonlySet<string> = new Set(['type', 'children', 'pos', 'id'])

function isHost(node: Node): node is Host {
  return node.type === 'list_item' || node.type === 'definition_description' || node.type === 'definition_term'
}

/** Whether the inline `node` leaves its line empty. */
function isBlank(node: Node): boolean {
  if (node.type === 'text') return LINE_BLANKS.test(node.value)
  if (node.type === 'soft_break') return true
  if (node.type === 'small_caps') return node.children.every(isBlank)
  if (node.type === 'inline_extension') {
    return isQualifiedExtension(node) && node.source === undefined && (node.fallback ?? node.children).every(isBlank)
  }
  return omittedPair(node)
}

/** Whether the block `node` writes nothing. */
function isBare(node: Block): boolean {
  if (node.type === 'paragraph') return node.caption === undefined && node.children.every(isBlank)
  if (node.type === 'heading') return node.children.every(isBlank)
  if (node.type === 'list' || node.type === 'definition_list') return node.children.length === 0
  return node.type === 'block_extension' && node.source === undefined && node.fallback.every(isBare)
}

/** Whether `node` is an item, a description or a term that is left with no content. */
export function isEmptyBody(node: Node): node is Host {
  if (!isHost(node)) return false
  return node.type === 'definition_term' ? node.children.every(isBlank) : node.children.every(isBare)
}

/** Whether the slot `step` of `node` is written in its place. A cell holds text, and a source stands for its fallback. */
function isWritten(node: Node, step: string): boolean {
  if (node.type === 'table') return false
  if (isQualifiedExtension(node)) return node.source === undefined && step === 'fallback'
  return isWrittenSlot(node, step)
}

/** Whether an empty body stands below `node`. */
function holdsEmptyBody(node: Node): boolean {
  if (isEmptyBody(node)) return true
  let found = false
  forEachSlot(node, (nodes, step) => { found ||= isWritten(node, step) && nodes.some(holdsEmptyBody) })
  return found
}

function emptyComment(): CommentNode {
  return { type: 'comment', form: 'line', value: '' }
}

/** Whether the loss of `node` is that of its breaks and pairs, and not its own. */
function losesContent(node: ParagraphNode): boolean {
  return node.children.some(({ type }) => type !== 'text') && Object.keys(node).every((key) => PLAIN_FIELDS.has(key)) &&
    node.children.every((child) => child.type !== 'text' || BLANKS.test(child.value))
}

/** The paths below `path` of what the bare `block` loses. */
function heldBy(block: Block, path: string): string[] {
  if (block.type === 'paragraph' && losesContent(block)) {
    return block.children.flatMap((child, at) => child.type === 'text' ? [] : [`${path}/children/${at}`])
  }
  if (block.type !== 'block_extension') return [path]
  return [path, ...block.fallback.flatMap((child, at) => heldBy(child, `${path}/fallback/${at}`))]
}

/** A copy of a tree in which each empty body holds an empty line comment. */
class FilledBodies {
  readonly document: DocumentNode
  private readonly source: DocumentNode
  private readonly lists = new MovedLists()
  /** The paths of the empty bodies and of what they held. */
  private readonly lost = new Set<string>()
  /** The paths of the comments, which the supplied tree does not have. */
  private readonly comments = new Set<string>()

  constructor(source: DocumentNode) {
    this.source = source
    this.document = copySlotTree(source, false)
    this.visit(this.document, '')
  }

  private visit(node: Node, path: string): void {
    if (isEmptyBody(node)) return this.fill(node, path)
    forEachSlot(node, (nodes, step, single) => {
      if (!isWritten(node, step)) return
      nodes.forEach((child, at) => { this.visit(child, single ? `${path}/${step}` : `${path}/${step}/${at}`) })
    })
  }

  private fill(node: Host, path: string): void {
    const slot = `${path}/children`
    this.lost.add(path)
    this.comments.add(`${slot}/0`)
    if (node.type !== 'definition_term') {
      node.children.forEach((child, at) => { for (const held of heldBy(child, `${slot}/${at}`)) this.lost.add(held) })
    }
    const list = owned(node.children)
    spliceAll(list, 0, list.length, [emptyComment()])
    // No node of the supplied tree stands where the comment does.
    this.lists.add(list, slot, [''])
  }

  /** `options` with the layout facts of the nodes that the copy holds. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    return this.lists.options(options)
  }

  /** `diagnostics` of the copy with the losses of the empty bodies in place of any entry at them or their comments. */
  losses(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    const kept = diagnostics.filter(({ code, path = '' }) =>
      !(code === 'structure-unspellable' && this.lost.has(path)) && !this.comments.has(path.replace(/\/value$/u, '')))
    const lost: Diagnostic[] = []
    walkPlaces(this.source, (frame, ordinal) => {
      const place: Place = placeOf(frame, ordinal)
      if (!this.lost.has(place.pointer)) return
      const entry = lossOf(frame.node, null)
      placeAt(entry, frame.node, place, '')
      lost.push(entry)
    })
    return inDocumentOrder(this.source, [...lost, ...kept])
  }
}

/** The paths of the extensions in `document` whose source the writer left out, so their fallback was written. */
function refusedSources(document: DocumentNode, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.flatMap(({ code, path }) => {
    if (code !== 'structure-unspellable' || path === undefined) return []
    const node = nodeAt(document, path)
    return node !== null && isQualifiedExtension(node) && node.source !== undefined ? [path] : []
  })
}

/** Whether an empty body stands around the node at `path` or below it. */
function touchesEmptyBody(document: DocumentNode, path: string): boolean {
  const node = nodeAt(document, path)
  if (node !== null && holdsEmptyBody(node)) return true
  const steps = path.split('/')
  for (let end = steps.length - 1; end > 1; end--) {
    const above = nodeAt(document, steps.slice(0, end).join('/'))
    if (above !== null && isEmptyBody(above)) return true
  }
  return false
}

/** Writes `document` with `write`, with an empty comment in each empty body. Each of them is a loss. */
export function withFilledBodies<T extends { output: WriteOutput }>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const bodies = holdsEmptyBody(document) ? new FilledBodies(document) : null
  const written = bodies === null ? write(document, options) : write(bodies.document, bodies.options(options))
  // C2-X-023: a source that does not read back gives way to the fallback, which may leave a body empty or hold one.
  const refused = refusedSources(document, written.output.diagnostics)
  if (refused.length > 0) {
    const spelled = withoutSources(document, refused)
    if (refused.some((path) => touchesEmptyBody(spelled, path))) return withFilledBodies(spelled, options, write)
  }
  if (bodies === null) return written
  return { ...written, output: { ...written.output, diagnostics: bodies.losses(written.output.diagnostics) } }
}
