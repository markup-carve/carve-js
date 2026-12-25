// Preserve authored heading targets, reference URLs, and image alternatives.
import { OPEN_BRACE } from './write-tables.ts'
import {
  type DocumentNode, type FootnoteNode, type InlineFootnoteNode, forEachSlot, type LinkNode, type Node,
  SOURCE_ORDER,
} from './ast.ts'
import { addFinding } from './diagnostics.ts'
import { foldLabel } from './ast-attributes.ts'
import { plainText } from './ast-text.ts'
import { readCore } from './core-read.ts'
import { referenceHeadingKey } from './resolve.ts'
import { slugify } from './slug.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'

/** The trees that were read from a source and not edited since. Without a loss the written source has their headings. */
export const readTrees = new WeakSet<DocumentNode>()

type SourceLinkWriter = RepairWriter & Pick<Writer, 'keyedLinkHrefs' | 'extensions'>
interface HeadingTargetWalk {
  document: DocumentNode
  found: Map<string, string | undefined>
  definitions: Map<string, FootnoteNode>
  notes: (FootnoteNode | InlineFootnoteNode)[]
  seen: Set<FootnoteNode | InlineFootnoteNode>
}

function queueHeadingNote(note: FootnoteNode | InlineFootnoteNode | undefined, walk: HeadingTargetWalk): void {
  if (note === undefined || walk.seen.has(note)) return
  walk.seen.add(note)
  walk.notes.push(note)
}

function recordHeadingTarget(node: Node & { type: 'heading' }, found: Map<string, string | undefined>): void {
  const key = foldLabel(plainText(node.children)).normalize('NFC')
  const id = node.attrs?.id ?? node.generatedId
  if (key !== '' && !found.has(key)) found.set(key, id === undefined ? undefined : `#${id}`)
}

/** Record headings and queue notes in the same body-then-used-notes order as reference resolution. */
function scanHeadingTargets(root: Node, walk: HeadingTargetWalk): void {
  const pending: Node[] = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'footnote' || node.type === 'snippet_definition') continue
    if (node.type === 'footnote_ref' || node.type === 'inline_footnote') {
      queueHeadingNote(node.type === 'footnote_ref' ? walk.definitions.get(node.key) : node, walk)
      continue
    }
    if (node.type === 'heading') recordHeadingTarget(node, walk.found)
    const first = pending.length
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) }, SOURCE_ORDER, walk.document.extensions)
    for (let left = first, right = pending.length - 1; left < right; left++, right--) {
      const child = pending[left]!
      pending[left] = pending[right]!
      pending[right] = child
    }
  }
}

/** C2-I-084: headings in the body precede those in used notes; unused notes supply no targets. */
function headingHrefs(document: DocumentNode): Map<string, string | undefined> {
  const walk: HeadingTargetWalk = { document, found: new Map(), definitions: new Map(), notes: [], seen: new Set() }
  for (const child of document.children) {
    if (child.type === 'footnote' && !walk.definitions.has(child.key)) walk.definitions.set(child.key, child)
  }
  scanHeadingTargets(document, walk)
  for (let at = 0; at < walk.notes.length; at++) {
    for (const child of walk.notes[at]!.children ?? []) scanHeadingTargets(child, walk)
  }
  return walk.found
}

/** A simple source has no authored ids or nested headings, so its current heading slugs suffice. */
function simpleHeadingHrefs(document: DocumentNode, source: string, w: SourceLinkWriter): Map<string, string | undefined> | null {
  if (source.includes(OPEN_BRACE) || w.losses.entries.length > 0) return null
  const found = new Map<string, string | undefined>()
  const seen = new Set<string>()
  for (const node of document.children) {
    if (node.type === 'paragraph' || node.type === 'link_reference_definition') continue
    if (node.type !== 'heading') return null
    const plain = plainText(node.children)
    const id = node.generatedId
    if (node.attrs?.id !== undefined || id === undefined || id !== slugify(plain, 'keep-case') || seen.has(id)) return null
    seen.add(id)
    const key = foldLabel(plain).normalize('NFC')
    if (key !== '' && !found.has(key)) found.set(key, `#${id}`)
  }
  return found
}

interface ReferenceHrefTargets {
  document: DocumentNode
  source: string
  w: SourceLinkWriter
  first: Map<string, string>
  externalKeys: ReadonlySet<string> | undefined
  written: DocumentNode | null
  headings: Map<string, string | undefined> | null
  simpleHeadings: boolean
  writtenHeadings: Map<string, string | undefined> | null
  cache: Map<string, string | undefined>
}

/** The target that the nearest source gives this keyed link. */
function referenceHref(link: LinkNode, targets: ReferenceHrefTargets): string | undefined {
  const first = targets.first.get(foldLabel(link.key!))
  return first === undefined && link.refForm !== 'shortcut' ? headingHref(targets, link.key!) : first
}

/** An external definition is known only by key here; its destination belongs to the caller's source context. */
function referenceHrefLost(link: LinkNode, targets: ReferenceHrefTargets): boolean {
  const key = foldLabel(link.key!)
  if (!targets.first.has(key) && targets.externalKeys?.has(key) === true) return false
  return link.href !== referenceHref(link, targets)
}

function keepsHeadings({ document, w }: ReferenceHrefTargets): boolean {
  return readTrees.has(document) && w.losses.entries.length === 0 && w.extensions.length === 0
}

/** The heading target read from source, unless the supplied IDs are provably current. */
function headingHref(targets: ReferenceHrefTargets, key: string): string | undefined {
  if (targets.cache.has(key)) return targets.cache.get(key)
  if (targets.headings === null) {
    const simple = simpleHeadingHrefs(targets.document, targets.source, targets.w)
    targets.simpleHeadings = simple !== null || keepsHeadings(targets)
    targets.headings = simple ?? headingHrefs(targets.document)
  }
  const headingKey = referenceHeadingKey(key)
  if (!targets.headings.has(headingKey)) {
    targets.cache.set(key, undefined)
    return undefined
  }
  if (!targets.simpleHeadings) {
    targets.written ??= readCore(targets.source, false)
    targets.writtenHeadings ??= headingHrefs(targets.written)
  }
  const href = (targets.writtenHeadings ?? targets.headings).get(headingKey)
  targets.cache.set(key, href)
  return href
}

/** C2-B-085, C2-I-084, C2-W-117: report a supplied href that a keyed link cannot read back. */
export function referenceHrefLosses(w: SourceLinkWriter, document: DocumentNode, source: string, externalKeys?: ReadonlySet<string>): void {
  if (w.keyedLinkHrefs.size === 0) return
  const lostDefinition = document.children.some((child) => child.type === 'link_reference_definition' && w.lost.has(child))
  const written = lostDefinition ? readCore(source, false) : null
  const first = new Map<string, string>()
  for (const child of (written ?? document).children) {
    if (child.type === 'link_reference_definition') {
      const key = foldLabel(child.key)
      if (!first.has(key)) first.set(key, child.href)
    }
  }
  const targets: ReferenceHrefTargets = { document, source, w, first, externalKeys, written, headings: null, simpleHeadings: false,
    writtenHeadings: null, cache: new Map() }
  const mismatched = [...w.keyedLinkHrefs].some((link) => referenceHrefLost(link, targets))
  if (!mismatched) return
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'link' && node.key !== undefined && node.href !== undefined && referenceHrefLost(node, targets)) {
      lose(w, node, 'href')
    }
    forEachSlot(node, (children) => { for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!) })
  }
}

/**
 * C2-W-011: `document` with each image without `alt` given the empty alt that `![](URL)` reads back as, and each
 * image with neither `src` nor `key` the empty `src` that `![alt]()` reads back as. A decorative image is no loss; an
 * unknown alt text is reported with `image-alt-unknown` and an unknown `src` with `image-src-unknown`, at the image.
 * Only the ancestors of such images are copied.
 */
export function withSourceAlts(w: SourceLinkWriter, document: DocumentNode): DocumentNode {
  const spine = new Set<object>()
  const visit = (item: Node): boolean => {
    let below = item.type === 'image' && unspelledImage(item as unknown as Record<string, unknown>)
    forEachSlot(item, (children) => { for (const child of children) below = visit(child) || below })
    if (below) spine.add(item)
    return below
  }
  if (!visit(document)) return document
  // Each occurrence gets its own copy, so a node object a tree uses twice is reported at each of its paths.
  const rewrite = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value
    const fields = value as Record<string, unknown>
    // A node off the spine holds no image to rewrite; the fields between two nodes (slot arrays, records) are walked.
    if (typeof fields['type'] === 'string' && !spine.has(value)) return value
    if (fields['type'] === 'image' && unspelledImage(fields)) return sourceImage(w, fields)
    let copy: Record<string, unknown> | null = null
    for (const key of Object.keys(fields)) {
      const next = rewrite(fields[key])
      if (next === fields[key]) continue
      copy ??= Array.isArray(value) ? [...(value as unknown[])] as unknown as Record<string, unknown> : { ...fields }
      copy[key] = next
    }
    return copy ?? value
  }
  return rewrite(document) as DocumentNode
}

function unspelledImage(fields: Record<string, unknown>): boolean {
  return fields['alt'] === undefined || (fields['src'] === undefined && fields['key'] === undefined)
}

/** A copy of the image `fields` with the empty alt and `src` its source spelling reads back as, its losses reported. */
function sourceImage(w: SourceLinkWriter, fields: Record<string, unknown>): Record<string, unknown> {
  const image: Record<string, unknown> = { ...fields }
  if (fields['alt'] === undefined) {
    image['alt'] = ''
    delete image['decorative']
    if (fields['decorative'] !== true) addFinding(w.losses, image as unknown as Node, {
      code: 'image-alt-unknown', severity: 'warning', channel: 'render-loss',
      message: 'Carve source cannot spell an unknown alt text; the image is written with an empty one' })
  }
  if (fields['src'] === undefined && fields['key'] === undefined) {
    image['src'] = ''
    addFinding(w.losses, image as unknown as Node, {
      code: 'image-src-unknown', severity: 'warning', channel: 'render-loss',
      message: 'Carve source cannot spell an image without a destination; the image is written with an empty one' })
  }
  return image
}

/** Writes a tree that is known to be valid, by the path `path`, and reports how it wrote it. */
