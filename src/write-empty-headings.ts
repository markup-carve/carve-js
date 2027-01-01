// C2-W-057: a heading with no content is left out and reported, as is a section that holds nothing else. What it holds can
// write nothing in more ways than having no child, so such a heading is emptied before the write. Its report stands for what
// it held, but an extension in it and what the fallback of that holds have reports of their own, as have the fields that no
// text can carry (C2-W-117).
import { pushAll, spliceAll } from './arrays.ts'
import {
  childNodes, type DocumentNode, forEachSlot, type HeadingNode, isInlineParent, isQualifiedExtension, type Node, nodeAt,
} from './ast.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { isWritten, refusedSources } from './write-empty-bodies.ts'
import { type LeavingOut, MovedLists, owned, withRefused } from './write-moved-lists.ts'
import { omittedPair, writesFallback } from './write-pairs.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { withoutSources } from './write-source-places.ts'
import { lossOf } from './write-state.ts'
import { isUnhosted, unhostedLosses } from './write-unhosted-fields.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

const BLANK = /^[ \t\n]*$/u

/** Whether `node` writes nothing, or only blanks and line endings. A CR is content that its line loses (C2-W-016). */
function writesNothing(node: Node): boolean {
  if (node.type === 'text') return BLANK.test(node.value)
  if (node.type === 'abbreviation') return BLANK.test(node.key)
  if (node.type === 'citation_group') return BLANK.test(node.raw)
  if (node.type === 'soft_break') return true
  if (node.type === 'ruby') return node.pairs.length === 0
  if (node.type === 'small_caps') return node.children.every(writesNothing)
  if (node.type === 'inline_extension') return writesFallback(node) && (node.fallback ?? node.children).every(writesNothing)
  return omittedPair(node)
}

/** Whether `node` is a heading without content, or a section that holds only those. */
function isBare(node: Node): boolean {
  return (node.type === 'heading' && node.children.every(writesNothing)) ||
    (node.type === 'section' && node.children.every(isBare))
}

/** The paths of the headings of `document` without content, also those without children, and of the sections of only those. */
function emptyHeadings(document: DocumentNode): string[] {
  const found: string[] = []
  const pending: [node: Node, path: string][] = [[document, '']]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, path] = next
    if (isBare(node)) found.push(path)
    if (isInlineParent(node)) continue
    forEachSlot(node, (children, step) => {
      if (step === 'caption' || !isWritten(node, step)) return
      children.forEach((child, at) => { pending.push([child, `${path}/${step}/${at}`]) })
    }, undefined, document.extensions)
  }
  return found
}

/** The paths of the extensions in `nodes`, and of what their fallback holds. A blank text there is no loss of its own. */
function lostIn(nodes: readonly Node[], slot: string, inFallback: boolean): string[] {
  return nodes.flatMap((node, at) => {
    const path = `${slot}/${at}`
    const isExtension = isQualifiedExtension(node)
    const own = isExtension || (inFallback && node.type !== 'text') ? [path] : []
    const [step, held] = node.type === 'inline_extension' && node.fallback !== undefined ? ['fallback', node.fallback]
      : ['children', childNodes(node)]
    return [...own, ...lostIn(held, `${path}/${step}`, isExtension || (inFallback && node.type === 'small_caps'))]
  })
}

/** `kept` with a loss at each of the paths `lost`, and at each field of a text in `headings` that source has no place for. */
function withLost(document: DocumentNode, kept: readonly Diagnostic[], headings: ReadonlySet<string>,
  lost: ReadonlySet<string>): Diagnostic[] {
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    const place = placeOf(frame, ordinal)
    // The loss of a node covers what stands in a slot that is never written.
    const isHeld = above?.mark === true &&
      (above.node.type === 'citation_group' ? !step.startsWith('metadata/') : isWritten(above.node, step.replace(/\/\d+$/u, '')))
    frame.mark = isHeld || headings.has(place.pointer)
    if (isHeld && isUnhosted(node)) pushAll(losses, unhostedLosses(node, place))
    if (!lost.has(place.pointer)) return
    const entry = lossOf(node, null)
    placeAt(entry, node, place, '')
    losses.push(entry)
  })
  return inDocumentOrder(document, [...kept, ...losses])
}

type Written = LeavingOut & { output: WriteOutput }

/** A copy of a tree without its headings that have no content. One that is all its list holds stays there without children. */
class WithoutEmptyHeadings {
  readonly document: DocumentNode
  private readonly source: DocumentNode
  private readonly headings: ReadonlySet<string>
  private readonly lists = new MovedLists()
  /** The paths of the headings that are taken out, and of what a heading held that has a loss of its own. */
  private readonly lost = new Set<string>()

  constructor(source: DocumentNode, headings: readonly string[]) {
    this.source = source
    this.document = copySlotTree(source)
    this.headings = new Set(headings)
    // The paths are those of the source tree, so the nodes are looked up before any list changes.
    const bySlot = new Map<string, number[]>()
    for (const path of headings) {
      const node = nodeAt(this.document, path)
      if (node?.type === 'heading') this.empty(node, path)
      const end = path.lastIndexOf('/')
      const slot = path.slice(0, end)
      const places = bySlot.get(slot) ?? []
      places.push(Number(path.slice(end + 1)))
      bySlot.set(slot, places)
    }
    const slots = [...bySlot].map(([slot, places]) => ({ slot, places, list: this.listAt(slot) }))
    for (const { slot, places, list } of slots) if (list !== null) this.takeOut(list, slot, new Set(places))
    // A section stands in front of what it holds here. That is lost with it.
    for (const path of headings) if (this.lost.has(path.split('/').slice(0, -2).join('/'))) this.lost.add(path)
  }

  private listAt(slot: string): Node[] | null {
    const end = slot.lastIndexOf('/')
    const parent = nodeAt(this.document, slot.slice(0, end))
    if (parent === null) return null
    let found: Node[] | null = null
    forEachSlot(parent, (children, step) => {
      if (step === slot.slice(end + 1)) found = owned(children)
    }, undefined, this.document.extensions)
    return found
  }

  private empty(node: HeadingNode, path: string): void {
    const slot = `${path}/children`
    for (const held of lostIn(node.children, slot, false)) this.lost.add(held)
    owned(node.children).length = 0
    this.lists.add(node.children, slot, [])
  }

  private takeOut(list: Node[], slot: string, places: ReadonlySet<number>): void {
    const steps = list.flatMap((_, at) => places.has(at) ? [] : [`${at}`])
    // C2-X-082: a fallback of one code block would stand for that block.
    if (steps.length === 0 || (slot.endsWith('/fallback') && steps.length === 1)) return
    for (const at of places) this.lost.add(`${slot}/${at}`)
    const kept = list.filter((_, at) => !places.has(at))
    spliceAll(list, 0, list.length, kept)
    this.lists.add(list, slot, steps)
  }

  options(options: WriteOptions | undefined): WriteOptions | undefined {
    return this.lists.options(options)
  }

  /** `written` with its paths, and its losses, at the places of the source tree. */
  located<T extends Written>(written: T): T {
    // In place: a report of a refused source is known by its identity.
    for (const entry of written.output.diagnostics) {
      if (entry.path !== undefined) entry.path = this.lists.sourcePath(this.document, entry.path)
    }
    const diagnostics = withLost(this.source, written.output.diagnostics, this.headings, this.lost)
    const extensions = [...this.lost].filter((path) => {
      const node = nodeAt(this.source, path)
      return node !== null && isQualifiedExtension(node)
    })
    return withRefused({ ...this.lists.located(this.document, written), output: { ...written.output, diagnostics } }, extensions)
  }
}

function writeEmptied<T extends Written>(document: DocumentNode, options: WriteOptions | undefined, headings: readonly string[],
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const copy = new WithoutEmptyHeadings(document, headings)
  return copy.located(write(copy.document, copy.options(options)))
}

/** Writes `document` with `write`, without its headings that have no content. */
export function withEmptyHeadings<T extends Written>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const headings = emptyHeadings(document)
  const written = headings.length === 0 ? write(document, options) : writeEmptied(document, options, headings, write)
  // C2-X-023: a source that gave way to its fallback can leave a heading empty, or bring one in.
  const leftOut = [...written.stats.leftOut ?? []].filter((path) => {
    const node = nodeAt(document, path)
    return node !== null && isQualifiedExtension(node) && node.source !== undefined
  })
  const refused = [...new Set([...leftOut, ...refusedSources(document, written.output.diagnostics)])]
  if (refused.length === 0) return written
  const spelled = withoutSources(document, refused)
  if (emptyHeadings(spelled).length === headings.length) return written
  return withRefused(withEmptyHeadings(spelled, options, write), refused)
}
