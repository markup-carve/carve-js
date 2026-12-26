// C2-W-057: an item, a description or a term without content is written as its marker and an empty line comment. The comment
// stands in for the content before the write, so the read-back compares the list around it as it is written. The blank blocks
// that open any other body are taken out before the write, so its first content takes the place behind the marker (C2-W-117).
import {
  type Block, type CommentNode, type DocumentNode, forEachSlot, isQualifiedExtension, type Node, nodeAt, type ParagraphNode,
} from './ast.ts'
import { type Diagnostic, inDocumentOrder, type Place, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { pushAll, spliceAll } from './arrays.ts'
import { type BlankLead, blankLeads, type BodyHost, isEmptyBody } from './write-blank-content.ts'
import { MovedLists, owned } from './write-moved-lists.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { isWrittenSlot, withoutSources } from './write-source-places.ts'
import { holdsFallback, lossOf } from './write-state.ts'
import { unhostedLosses } from './write-unhosted-fields.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

const BLANKS = /^[ \t]*$/u
/** The fields of a paragraph that is reported by what it holds. */
const PLAIN_FIELDS: ReadonlySet<string> = new Set(['type', 'children', 'pos', 'id'])

/** Whether the slot `step` of `node` is written in its place. A cell holds text, and a source stands for its fallback. */
function isWritten(node: Node, step: string): boolean {
  if (node.type === 'table') return false
  if (isQualifiedExtension(node)) return node.source === undefined && step === 'fallback'
  return isWrittenSlot(node, step)
}

interface BodyVisitor {
  empty: (node: BodyHost, path: string) => void
  /** Called after the visit of what stands below the body, so it may change the lists of `leads`. */
  opened: (leads: readonly BlankLead[], path: string) => void
}

/** Calls `found` with the path of each empty body below `node`, and of each body that blank blocks open. */
function eachBlankBody(node: Node, path: string, found: BodyVisitor): void {
  if (isEmptyBody(node)) return found.empty(node, path)
  forEachSlot(node, (nodes, step, single) => {
    if (!isWritten(node, step)) return
    nodes.forEach((child, at) => { eachBlankBody(child, single ? `${path}/${step}` : `${path}/${step}/${at}`, found) })
  })
  const leads = blankLeads(node)
  if (leads.length > 0) found.opened(leads, path)
}

/** The paths of the empty bodies and of the blank blocks that open a body. */
function blankPlaces(document: DocumentNode): ReadonlySet<string> {
  const paths = new Set<string>()
  eachBlankBody(document, '', {
    empty: (_, path) => { paths.add(path) },
    opened: (leads, path) => {
      for (const { step, count } of leads) for (let at = 0; at < count; at++) paths.add(`${path}/${step}/${at}`)
    },
  })
  return paths
}

function emptyComment(): CommentNode {
  return { type: 'comment', form: 'line', value: '' }
}

/** Whether the loss of `node` is that of its breaks and pairs, and not its own. */
function losesContent(node: ParagraphNode): boolean {
  return node.children.some(({ type }) => type !== 'text') && Object.keys(node).every((key) => PLAIN_FIELDS.has(key)) &&
    node.children.every((child) => child.type !== 'text' || BLANKS.test(child.value))
}

/** The paths of the blank inline `nodes` in `slot` that are lost: `all` but the texts, or the extensions and what they hold. */
function heldInline(nodes: readonly Node[], slot: string, all: boolean): string[] {
  return nodes.flatMap((node, at) => {
    const path = `${slot}/${at}`
    if (node.type === 'inline_extension') {
      const [step, held] = node.fallback === undefined ? ['children', node.children] : ['fallback', node.fallback]
      return [path, ...heldInline(held, `${path}/${step}`, true)]
    }
    const own = all && node.type !== 'text' ? [path] : []
    if (node.type !== 'small_caps') return own
    // The loss of small caps names the breaks in them.
    const breaks = new Set(node.children.flatMap(({ type }, place) => type === 'soft_break' ? [`${path}/children/${place}`] : []))
    return [...own, ...heldInline(node.children, `${path}/children`, all).filter((held) => !breaks.has(held))]
  })
}

/** The paths of what the bare `block` at `path` loses. In an empty body the loss of the body covers that of a paragraph. */
function heldBy(block: Block, path: string, inEmptyBody: boolean): string[] {
  if (block.type === 'block_extension' || block.type === 'section') {
    const [step, held] = block.type === 'section' ? ['children', block.children] : ['fallback', block.fallback]
    return [path, ...held.flatMap((child, at) => heldBy(child, `${path}/${step}/${at}`, inEmptyBody))]
  }
  if (block.type !== 'paragraph' && block.type !== 'heading') return [path]
  const losesInline = block.type === 'paragraph' && losesContent(block)
  return [...(losesInline && inEmptyBody ? [] : [path]), ...heldInline(block.children, `${path}/children`, losesInline)]
}

/** A copy of a tree in which each empty body holds an empty line comment, and any other body starts with its content. */
class FilledBodies {
  readonly document: DocumentNode
  private readonly source: DocumentNode
  private readonly lists = new MovedLists()
  private readonly hosts = new Set<string>()
  /** The paths of the blocks that are taken out. */
  private readonly removed = new Set<string>()
  /** The paths of the empty bodies and of what they held, and of the blocks that are taken out with what they held. */
  private readonly lost = new Set<string>()
  /** The paths that stand for the comments, which the supplied tree does not have. */
  private readonly comments = new Set<string>()

  constructor(source: DocumentNode) {
    this.source = source
    this.document = copySlotTree(source, false)
    eachBlankBody(this.document, '', {
      empty: (node, path) => { this.fill(node, path) },
      opened: (leads, path) => { for (const lead of leads) this.open(lead, `${path}/${lead.step}`) },
    })
  }

  private fill(node: BodyHost, path: string): void {
    const slot = `${path}/children`
    this.hosts.add(path)
    this.lost.add(path)
    this.comments.add(`${slot}/`)
    if (node.type !== 'definition_term') {
      node.children.forEach((child, at) => { for (const held of heldBy(child, `${slot}/${at}`, true)) this.lost.add(held) })
    }
    const list = owned(node.children)
    spliceAll(list, 0, list.length, [emptyComment()])
    // No node of the supplied tree stands where the comment does.
    this.lists.add(list, slot, [''])
  }

  private open({ nodes, count }: BlankLead, slot: string): void {
    const steps = nodes.map((_, at) => `${at}`)
    for (let at = 0; at < count; at++) {
      this.removed.add(`${slot}/${at}`)
      for (const held of heldBy(nodes[at]!, `${slot}/${at}`, false)) this.lost.add(held)
    }
    spliceAll(owned(nodes), 0, count, [])
    this.lists.add(nodes, slot, steps.slice(count))
  }

  /** `options` with the layout facts of the nodes that the copy holds. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    return this.lists.options(options)
  }

  /** Moves the paths of `diagnostics` from the copy to the source tree. */
  locate(diagnostics: readonly Diagnostic[]): void {
    for (const entry of diagnostics) {
      if (entry.path !== undefined) entry.path = this.lists.sourcePath(this.document, entry.path)
    }
  }

  /** The located `diagnostics` with the losses of the blank content in place of any entry at it or at a comment. */
  losses(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    const kept = diagnostics.filter(({ code, path = '' }) =>
      !(code === 'structure-unspellable' && this.lost.has(path)) && !this.comments.has(path.replace(/\/value$/u, '')))
    const lost: Diagnostic[] = []
    walkPlaces(this.source, (frame, ordinal) => {
      const place: Place = placeOf(frame, ordinal)
      const { above } = frame
      const isHeld = this.removed.has(place.pointer) ||
        (above?.mark === true && isWritten(above.node, frame.step.replace(/\/\d+$/u, '')))
      frame.mark = isHeld || this.hosts.has(place.pointer)
      if (isHeld) pushAll(lost, unhostedLosses(frame.node, place))
      if (!this.lost.has(place.pointer)) return
      const entry = lossOf(frame.node, null)
      placeAt(entry, frame.node, place, '')
      lost.push(entry)
    })
    return inDocumentOrder(this.source, [...lost, ...kept])
  }
}

/**
 * `document` without the sources that gave way to their fallback (C2-X-023), where that leaves a body empty or with a blank
 * start, or brings in such a body. `known` holds the blank places of `document`.
 */
function withoutRefused(document: DocumentNode, diagnostics: readonly Diagnostic[], known: ReadonlySet<string>): DocumentNode | null {
  const refused = diagnostics.flatMap((entry) => {
    const node = holdsFallback(entry) && entry.path !== undefined ? nodeAt(document, entry.path) : null
    return node !== null && isQualifiedExtension(node) && node.source !== undefined ? [entry.path!] : []
  })
  if (refused.length === 0) return null
  const spelled = withoutSources(document, refused)
  return [...blankPlaces(spelled)].every((path) => known.has(path)) ? null : spelled
}

/** Writes `document` with `write`, with an empty comment in each empty body and without the blank blocks that open one. */
export function withFilledBodies<T extends { output: WriteOutput }>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const known = blankPlaces(document)
  const bodies = known.size > 0 ? new FilledBodies(document) : null
  const written = bodies === null ? write(document, options) : write(bodies.document, bodies.options(options))
  const { diagnostics } = written.output
  bodies?.locate(diagnostics)
  const spelled = withoutRefused(document, diagnostics, known)
  if (spelled !== null) return withFilledBodies(spelled, options, write)
  return bodies === null ? written : { ...written, output: { ...written.output, diagnostics: bodies.losses(diagnostics) } }
}
