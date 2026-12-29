// C2-W-057: an item, a description or a term without content is written as its marker and an empty line comment. The comment
// stands in for the content before the write, so the read-back compares the list around it as it is written. The blank blocks
// and line breaks that open any other body are taken out before the write, so its first content takes the place behind the
// marker (C2-W-117). In a supplied tree a line of one CR is such a break too, as the line ending takes the CR (C2-W-016).
import {
  type Block, childNodes, type CommentNode, type DocumentNode, forEachSlot, isQualifiedExtension, type Node, nodeAt, type ParagraphNode,
} from './ast.ts'
import { type Diagnostic, inDocumentOrder, type Place, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { pushAll, spliceAll } from './arrays.ts'
import { type BlankLead, blankLeads, type BodyHost, type BreakLead, isEmptyBody, isEmptyNote } from './write-blank-content.ts'
import { type LeavingOut, MovedLists, owned, withRefused } from './write-moved-lists.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { isWrittenSlot, withoutSources } from './write-source-places.ts'
import { holdsFallback, lossOf } from './write-state.ts'
import { unhostedLosses } from './write-unhosted-fields.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

const BLANKS = /^[ \t]*(?:\r[ \t]*)?$/u
/** The fields of a paragraph that is reported by what it holds. */
const PLAIN_FIELDS: ReadonlySet<string> = new Set(['type', 'children', 'pos', 'id'])

/** Whether the slot `step` of `node` is written in its place. A cell holds text, and a source stands for its fallback. */
export function isWritten(node: Node, step: string): boolean {
  if (node.type === 'table') return false
  if (isQualifiedExtension(node)) return node.source === undefined && step === 'fallback'
  return isWrittenSlot(node, step)
}

interface BodyVisitor {
  empty: (node: BodyHost, path: string) => void
  emptyNote: (path: string) => void
  /** Called after the visit of what stands below the body, so it may change the lists of `leads`. */
  opened: (leads: readonly BlankLead[], path: string) => void
}

/**
 * Calls `found` with the path of each empty body below `node`, and of each body that blank blocks open.
 * `crs`: whether a line of one CR is blank.
 */
function eachBlankBody(node: Node, path: string, crs: boolean, found: BodyVisitor): void {
  if (isEmptyBody(node, crs)) return found.empty(node, path)
  if (isEmptyNote(node, crs)) found.emptyNote(path)
  forEachSlot(node, (nodes, step, single) => {
    if (!isWritten(node, step)) return
    // C2-W-012: a caption is written on one line, where a CR between two blocks stays.
    const inBody = crs && !step.startsWith('caption')
    nodes.forEach((child, at) => { eachBlankBody(child, single ? `${path}/${step}` : `${path}/${step}/${at}`, inBody, found) })
  })
  const leads = blankLeads(node, crs)
  if (leads.length > 0) found.opened(leads, path)
}

/** The paths of the empty bodies, and of the blank blocks and line breaks that open a body. */
function blankPlaces(document: DocumentNode, crs: boolean): ReadonlySet<string> {
  const paths = new Set<string>()
  eachBlankBody(document, '', crs, {
    empty: (_, path) => { paths.add(path) },
    emptyNote: (path) => { paths.add(path) },
    opened: (leads, path) => {
      for (const lead of leads) {
        for (let at = 0; at < lead.count; at++) paths.add(`${path}/${lead.step}/${at}`)
        if ('text' in lead && lead.text !== null) paths.add(`${path}/${lead.step}/${lead.count}/value`)
      }
    },
  })
  return paths
}

function emptyComment(): CommentNode {
  return { type: 'comment', form: 'line', value: '' }
}

function holdsCr(node: Node): boolean {
  return node.type === 'text' && node.value.includes('\r')
}

/** Whether the loss of `node` is that of its breaks, pairs and CRs, and not its own. */
function losesContent(node: ParagraphNode): boolean {
  return node.children.some((child) => child.type !== 'text' || holdsCr(child)) &&
    Object.keys(node).every((key) => PLAIN_FIELDS.has(key)) &&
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
    if (node.type !== 'small_caps') return [...own, ...heldInline(childNodes(node), `${path}/children`, false)]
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
  const slot = `${path}/children`
  const crs = losesInline ? textsWith(block.children, slot, /\r/u) : []
  return [...(losesInline && inEmptyBody ? [] : [path]), ...heldInline(block.children, slot, losesInline), ...crs]
}

/** The paths of the texts in the inline `nodes` at `slot` that hold a match of `pattern`. */
function textsWith(nodes: readonly Node[], slot: string, pattern: RegExp): string[] {
  return nodes.flatMap((node, at) => {
    if (node.type === 'text') return pattern.test(node.value) ? [`${slot}/${at}`] : []
    if (node.type !== 'inline_extension' && node.type !== 'small_caps') return []
    if (node.type === 'inline_extension' && node.fallback !== undefined) {
      return textsWith(node.fallback, `${slot}/${at}/fallback`, pattern)
    }
    return textsWith(node.children, `${slot}/${at}/children`, pattern)
  })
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
  /** The paths of the texts that lost a line feed or a CR. */
  private readonly broken = new Set<string>()
  /** The paths that stand for the comments, which the supplied tree does not have. */
  private readonly comments = new Set<string>()

  constructor(source: DocumentNode, crs: boolean) {
    this.source = source
    this.document = copySlotTree(source, false)
    eachBlankBody(this.document, '', crs, {
      empty: (node, path) => { this.fill(node, path) },
      emptyNote: (path) => { this.lost.add(path) },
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

  private open(lead: BlankLead, slot: string): void {
    const { nodes, count } = lead
    const steps = nodes.map((_, at) => `${at}`)
    for (let at = 0; at < count; at++) this.removed.add(`${slot}/${at}`)
    if ('text' in lead) this.loseBreaks(lead, slot)
    else {
      lead.nodes.slice(0, count).forEach((node, at) => {
        for (const held of heldBy(node, `${slot}/${at}`, false)) this.lost.add(held)
      })
    }
    spliceAll(owned(nodes), 0, count, [])
    this.lists.add(nodes, slot, steps.slice(count))
  }

  private loseBreaks({ nodes, count, text, inCaps }: BreakLead, slot: string): void {
    const taken = nodes.slice(0, count)
    heldInline(taken, slot, true).forEach((path) => { this.lost.add(path) })
    if (inCaps) taken.forEach(({ type }, at) => { if (type === 'soft_break') this.lost.delete(`${slot}/${at}`) })
    for (const path of textsWith(taken, slot, /[\n\r]/u)) this.broken.add(path)
    if (text === null) return
    this.broken.add(`${slot}/${count}`)
    owned(nodes)[count] = text
  }

  /** `options` with the layout facts of the nodes that the copy holds. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    return this.lists.options(options)
  }

  /** `written` with its left out sources at the paths of the source tree. */
  located<T extends LeavingOut>(written: T): T {
    return this.lists.located(this.document, written)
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
      !(code === 'structure-unspellable' && this.lost.has(path)) && !this.comments.has(path.replace(/\/value$/u, '')) &&
      !(path.endsWith('/value') && this.broken.has(path.slice(0, -'/value'.length))))
    const lost: Diagnostic[] = []
    const values: Diagnostic[] = []
    walkPlaces(this.source, (frame, ordinal) => {
      const place: Place = placeOf(frame, ordinal)
      const { above } = frame
      const isHeld = this.removed.has(place.pointer) ||
        (above?.mark === true && isWritten(above.node, frame.step.replace(/\/\d+$/u, '')))
      frame.mark = isHeld || this.hosts.has(place.pointer)
      if (isHeld) pushAll(lost, unhostedLosses(frame.node, place))
      const lose = (list: Diagnostic[], field: string | null, step: string): void => {
        const entry = lossOf(frame.node, field)
        placeAt(entry, frame.node, place, step)
        list.push(entry)
      }
      if (this.lost.has(place.pointer)) lose(lost, null, '')
      if (this.broken.has(place.pointer)) lose(values, 'value', '/value')
    })
    return inDocumentOrder(this.source, [...lost, ...kept, ...values])
  }
}

/** The paths of the extensions of `document` whose source gave way to the fallback (C2-X-023), as `diagnostics` report them. */
export function refusedSources(document: DocumentNode, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.flatMap((entry) => {
    const node = holdsFallback(entry) && entry.path !== undefined ? nodeAt(document, entry.path) : null
    return node !== null && isQualifiedExtension(node) && node.source !== undefined ? [entry.path!] : []
  })
}

/**
 * `document` without the sources that gave way to their fallback (C2-X-023), where that leaves a body empty or with a blank
 * start, or brings in such a body. `known` holds the blank places of `document`.
 */
function withoutRefused(document: DocumentNode, diagnostics: readonly Diagnostic[], known: ReadonlySet<string>,
  crs: boolean): { spelled: DocumentNode, refused: string[] } | null {
  const refused = refusedSources(document, diagnostics)
  if (refused.length === 0) return null
  const spelled = withoutSources(document, refused)
  const places = blankPlaces(spelled, crs)
  // A place is gone where a paragraph that was left out is all that keeps its footnote now.
  return places.size === known.size && [...places].every((path) => known.has(path)) ? null : { spelled, refused }
}

/**
 * Writes `document` with `write`, with an empty comment in each empty body and without the blank blocks that open one. `crs`:
 * whether a line of one CR is blank.
 */
export function withFilledBodies<T extends LeavingOut & { output: WriteOutput }>(document: DocumentNode, options: WriteOptions | undefined,
  crs: boolean, write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const known = blankPlaces(document, crs)
  const bodies = known.size > 0 ? new FilledBodies(document, crs) : null
  const written = bodies === null ? write(document, options) : bodies.located(write(bodies.document, bodies.options(options)))
  const { diagnostics } = written.output
  bodies?.locate(diagnostics)
  const again = withoutRefused(document, diagnostics, known, crs)
  if (again !== null) return withRefused(withFilledBodies(again.spelled, options, crs, write), again.refused)
  return bodies === null ? written : { ...written, output: { ...written.output, diagnostics: bodies.losses(diagnostics) } }
}
