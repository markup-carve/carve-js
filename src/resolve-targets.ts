// Heading ids, reference destinations and cross-references after the structural walk.
import type { DiagnosticCode } from './diagnostic-codes.ts'
import {
  type BlockExtensionNode, type CaptionNode, type FigureGroupNode, type HeadingNode, type Inline,
  type LinkReferenceDefinitionNode, type Node, captionedFence, captionOf, childNodes,
} from './ast.ts'
import { foldLabel } from './ast-attributes.ts'
import { captionLabelText, plainText, writtenText } from './ast-text.ts'
import { addFinding } from './diagnostics.ts'
import { attributesAct } from './include.ts'
import { inDocumentOrder, type Place } from './resolve-views.ts'
import { slugify } from './slug.ts'
import { trimEndWhitespace } from './source.ts'
import type { HeadingIds } from './options.ts'
import type { CaptionHost, IdMode, Reference, Resolution, Scope, Walk } from './resolve.ts'

export function report(resolution: Resolution, node: Node, code: DiagnosticCode, message: string): void {
  addFinding(resolution.findings, node, { code, severity: 'warning', channel: 'parse', message })
}

/** C2-N-055: the definition of `key` in the file of the walk, then in each file further out. */
export function lookUp<T>(scope: Scope, key: string, table: (scope: Scope) => Map<string, T>): T | undefined {
  for (let at: Scope | null = scope; at !== null; at = at.outer) {
    const found = table(at).get(key)
    if (found !== undefined) return found
  }
  return undefined
}

const DEFINITIONS = (scope: Scope): Map<string, LinkReferenceDefinitionNode> => scope.definitions

/** The first top-level number mark of a caption, including one in a later block (C2-B-207). */
export function captionMark(caption: CaptionNode): { block: number, children: Inline[], mark: number } | null {
  for (let block = 0; block < caption.children.length; block++) {
    const node = caption.children[block]
    if (node?.type !== 'paragraph' && node?.type !== 'heading') continue
    const mark = node.children.findIndex((child) => child.type === 'caption_number')
    if (mark >= 0) return { block, children: node.children, mark }
  }
  return null
}

export function headingId(heading: HeadingNode): string | undefined {
  return heading.attrs?.id ?? heading.generatedId
}

export function headingTextKey(heading: HeadingNode): string {
  return foldLabel(plainText(heading.children)).normalize('NFC')
}

/**
 * C2-I-084: the folded plain text of each heading that can be a target; the first heading wins. The tree alone gives
 * it, so a tree resolves the same with and without its source.
 */
export function headingIndex(headings: readonly HeadingNode[], mode: IdMode): Map<string, HeadingNode> {
  const index = new Map<string, HeadingNode>()
  for (const heading of headings) {
    if (mode === 'off' ? heading.attrs?.id === undefined : mode === 'parse' && headingId(heading) === undefined) continue
    const text = headingTextKey(heading)
    if (text !== '' && !index.has(text)) index.set(text, heading)
  }
  return index
}

/** What a reference resolves to: a definition, or a heading (C2-I-084). */
export type Target = LinkReferenceDefinitionNode | HeadingNode

const HEADING_LINKS = new WeakMap<Resolution, ReadonlySet<Node>>()

/** Keeps which references of `resolution` lead to a heading: a definition in an included file can have the same key. */
export function keepHeadingLinks(resolution: Resolution, targets: ReadonlyMap<Reference, Target>): void {
  HEADING_LINKS.set(resolution, new Set([...targets].flatMap(([ref, target]) => target.type === 'heading' ? [ref] : [])))
}

/** Whether the reference `node` leads to a heading in `resolution`. */
export function leadsToHeading(resolution: Resolution, node: Node): boolean {
  return HEADING_LINKS.get(resolution)?.has(node) === true
}

/** C2-A-109: the definition or the heading each reference resolves to. An image never resolves to a heading (C2-I-083). */
export function findTargets(walk: Walk, mode: IdMode,
  headingFor: (headings: Map<string, HeadingNode>, key: string) => HeadingNode | undefined): Map<Reference, Target> {
  const targets = new Map<Reference, Target>()
  // The headings are indexed when the first reference finds no definition, which most documents never need.
  let headings: Map<string, HeadingNode> | null = null
  for (const reference of walk.references) {
    const key = reference.key
    if (key === undefined) continue
    const scope = walk.scopes.size === 0 ? undefined : walk.scopes.get(reference)
    let target: Target | undefined = scope === undefined ? walk.resolution.definitions.get(key) : lookUp(scope, key, DEFINITIONS)
    if (scope !== undefined && target !== undefined) walk.resolution.definitionOf.set(reference, target)
    // C2-I-081, C2-A-213: a heading alone never forms a shortcut reference, so a supplied one stays unresolved.
    if (target === undefined && reference.type === 'link' && reference.refForm !== 'shortcut') {
      headings ??= headingIndex(walk.headings, mode)
      target = headingFor(headings, key)
    }
    if (target !== undefined) targets.set(reference, target)
  }
  return targets
}

function duplicateIdMessage(id: string): string {
  return `Duplicate authored id "${id}": the first node in document order wins id lookup. Change one id.`
}

function authoredId(node: Node): string[] {
  return node.attrs?.id === undefined ? [] : [node.attrs.id]
}

/**
 * C2-H-024: authored ids are reserved first, in document order, also that of an unresolved reference,
 * which writes its block as text (C2-I-085). C2-A-039: the first node of an id wins, whatever its type.
 */
export function reserveIds(walk: Walk): Set<string> {
  const { identified } = walk
  const taken = new Set(identified.flatMap(authoredId))
  if (taken.size < identified.length) {
    const ordered = inDocumentOrder(walk, identified)
    reportDuplicateIds(walk, ordered.map(({ node }) => node))
    walk.idOrder = targetOrder(ordered)
  }
  return taken
}

/** The first place of each node that is written, since a node object can stand at several. */
function targetOrder(places: readonly Place[]): Map<Node, number> {
  const order = new Map<Node, number>()
  for (const [at, { node, written }] of places.entries()) if (written && !order.has(node)) order.set(node, at)
  return order
}

function reportDuplicateIds(walk: Walk, nodes: readonly Node[]): void {
  const seen = new Set<string>()
  for (const node of nodes) {
    for (const id of authoredId(node)) {
      if (seen.has(id)) report(walk.resolution, node, 'duplicate-id', duplicateIdMessage(id))
      seen.add(id)
    }
  }
}

/** A `delete` calls into the engine, also where the field is absent. */
function dropGeneratedId(heading: HeadingNode): void {
  if ('generatedId' in heading) delete heading.generatedId
}

/** C2-H-022, C2-H-024: a slug that is taken gets the suffix `-2`, then `-3`, and so on. */
export function generateIds(walk: Walk, mode: IdMode, taken: Set<string>, published?: ReadonlyMap<HeadingNode, string>): void {
  if (mode === 'parse') {
    for (const heading of walk.headings) {
      if (heading.attrs?.id === undefined && heading.generatedId !== undefined) taken.add(heading.generatedId)
    }
    const { missingIds } = walk.admitted
    if (missingIds !== undefined) generateNewIds(walk.headings.filter((heading) => heading.generatedId === undefined), missingIds, taken)
    return
  }
  generateNewIds(walk.headings, mode, taken, published)
}

function generateNewIds(headings: readonly HeadingNode[], mode: HeadingIds, taken: Set<string>,
  published?: ReadonlyMap<HeadingNode, string>): void {
  const suffixes = new Map<string, number>()
  for (const heading of headings) {
    dropGeneratedId(heading)
    if (mode === 'off' || heading.attrs?.id !== undefined) continue
    const slug = slugify(plainText(heading.children), mode)
    let id = slug
    let suffix = suffixes.get(slug) ?? 1
    while (taken.has(id)) id = `${slug}-${++suffix}`
    const kept = published?.get(heading)
    // carve#7174: a published id the ids applied so far do not generate is authored, so it is reserved and takes no suffix.
    if (kept !== undefined && kept !== id) {
      heading.attrs = { ...heading.attrs, id: kept }
      taken.add(kept)
      continue
    }
    suffixes.set(slug, suffix)
    taken.add(id)
    heading.generatedId = id
  }
}

/**
 * C2-H-156: `adm-1`, `adm-2` and so on, in the order of the walk, which has the bodies of the notes
 * behind the document. A directive counts only when it places the footnote section.
 */
export function generateLabelIds(walk: Walk, taken: Set<string>): void {
  const resolution = walk.resolution
  let count = 0
  for (const node of walk.titled) {
    if (node.type === 'directive' && resolution.notes.length === 0) continue
    const base = `adm-${++count}`
    let id = base
    for (let suffix = 2; taken.has(id); suffix++) id = `${base}-${suffix}`
    taken.add(id)
    resolution.labelIds.set(node, id)
  }
}

/** C2-H-202: note and reference ids take the next free suffix after all other generated ids. */
export function generateNoteIds(walk: Walk, taken: Set<string>): void {
  function free(base: string): string {
    let id = base
    for (let suffix = 2; taken.has(id); suffix++) id = `${base}-${suffix}`
    taken.add(id)
    return id
  }
  for (const { node, note, ordinal, authored } of walk.noteRefs) {
    if (ordinal === 1) note.id = free(`fn${note.number}`)
    if (authored) continue
    const id = free(ordinal === 1 ? `fnref${note.number}` : `fnref${note.number}-${ordinal}`)
    note.refIds[ordinal - 1] = id
    walk.resolution.refIds.set(node, id)
  }
}

/** C2-A-107: sets or clears the destination of `reference`: `href` of a link, `src` of an image. */
function setDestination(reference: Reference, destination: string | undefined): void {
  if (reference.type === 'link') {
    if (destination === undefined) delete reference.href
    else reference.href = destination
  } else if (destination === undefined) {
    delete reference.src
  } else {
    reference.src = destination
  }
}

/** C2-A-135: no result field is read from the tree; C2-A-115: a resolved use takes its definition's tooltip. */
export function setDestinations(walk: Walk, targets: Map<Reference, Target>): void {
  for (const reference of walk.references) {
    const target = targets.get(reference)
    delete reference.tooltip
    if (target === undefined) {
      // C2-A-107: an absent destination means unresolved.
      setDestination(reference, undefined)
    } else if (target.type === 'heading') {
      setDestination(reference, `#${headingId(target) ?? ''}`)
    } else {
      setDestination(reference, target.href)
      if (target.tooltip !== undefined) reference.tooltip = target.tooltip
    }
  }
}

/**
 * C2-B-208: the sequence key of a caption: the plain text of its label, which is what stands before
 * the mark, without trailing whitespace.
 */
function captionKey(walk: Walk, children: Inline[], mark: number): string {
  return trimEndWhitespace(captionLabelText(children.slice(0, mark), walk.symbols))
}

/** C2-H-149: the next number of the sequence of `key`. */
function nextNumber(sequences: Map<string, number>, key: string): number {
  const n = (sequences.get(key) ?? 0) + 1
  sequences.set(key, n)
  return n
}

/**
 * C2-H-149, C2-H-151: each caption with a mark and each numbered equation takes the next number of
 * the sequence of its key, in the order of the walk. A panel caption takes none (C2-H-066).
 */
function numberCaptions(walk: Walk, anchors: Anchors): void {
  const sequences = new Map<string, number>()
  for (const use of walk.captions) {
    if (use.caption === null) {
      use.host.number = nextNumber(sequences, use.prefix)
      continue
    }
    const found = captionMark(use.caption)
    if (found === null) continue
    const { children, mark } = found
    const number = children[mark]
    if (number?.type !== 'caption_number') continue
    if (use.panel) {
      delete number.n
      continue
    }
    const label = captionKey(walk, children, mark)
    const n = nextNumber(sequences, label)
    number.n = n
    captionAnchors(use.host, label === '' ? String(n) : `${label} ${n}`, anchors, captionTitle(use.caption))
  }
}

/** C2-H-096: omit the label, number mark and punctuation directly behind it. */
function captionTitle(caption: CaptionNode): string {
  const found = captionMark(caption)
  if (found === null) return captionBlocksText(caption.children)
  const before = captionBlockTexts(caption.children.slice(0, found.block))
  const tail = writtenText(found.children.slice(found.mark + 1)).replace(/^[\s:;,.!?–—-]+/u, '')
  const after = captionBlockTexts(caption.children.slice(found.block + 1))
  return joinCaptionText([...before, tail, ...after])
}

/** C2-H-143: render-aware inline text, with one space between caption blocks. */
function captionBlocksText(blocks: readonly Node[]): string {
  return joinCaptionText(captionBlockTexts(blocks))
}

/** Return each caption block's text separately so empty blocks keep their boundary. */
function captionBlockTexts(blocks: readonly Node[]): string[] {
  const parts: string[] = []
  const pending = [...blocks].reverse()
  for (let block = pending.pop(); block !== undefined; block = pending.pop()) {
    if (block.type === 'paragraph' || block.type === 'heading') {
      parts.push(writtenText(block.children))
      continue
    }
    for (const child of [...childNodes(block)].reverse()) pending.push(child)
  }
  return parts
}

/** Keep text at the outer edges while reducing each block boundary to one space. */
function joinCaptionText(parts: readonly string[]): string {
  return parts.map((part, index) => {
    if (index === 0 && index === parts.length - 1) return part
    if (index === 0) return part.trimEnd()
    if (index === parts.length - 1) return part.trimStart()
    return part.trim()
  }).join(' ')
}

/** Anchors by id. C2-H-024: the first node in document order takes an id, also where the walk reached it later. */
class Anchors {
  readonly texts = new Map<string, string>()
  readonly titles = new Map<string, string>()
  private readonly places = new Map<string, number>()
  private readonly order: ReadonlyMap<Node, number> | null

  constructor(order: ReadonlyMap<Node, number> | null) {
    this.order = order
  }

  take(id: string, node: Node, text: string, title?: string): void {
    this.put(id, this.order?.get(node) ?? 0, text, title)
  }

  add(other: Anchors): void {
    for (const [id, text] of other.texts) this.put(id, other.places.get(id) ?? 0, text, other.titles.get(id))
  }

  private put(id: string, at: number, text: string, title: string | undefined): void {
    if (at >= (this.places.get(id) ?? Infinity)) return
    this.places.set(id, at)
    this.texts.set(id, text)
    if (title === undefined) this.titles.delete(id)
    else this.titles.set(id, title)
  }
}

/** C2-H-095: the id of a numbered caption's host is a target, and so is each panel of a group. */
function captionAnchors(
  host: CaptionHost | BlockExtensionNode, text: string, anchors: Anchors, title: string,
): void {
  const id = attributesAct(host) ? host.attrs?.id : undefined
  if (id !== undefined) anchors.take(id, host, text, title)
  if (host.type === 'figure_group') panelAnchors(host, text, anchors)
}

/** C2-H-096: `a` to `z`, then `aa`, `ab` and so on. */
function panelLetter(index: number): string {
  let out = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(97 + ((n - 1) % 26)) + out
  return out
}

/** C2-H-095, C2-A-084: each panel of a numbered group is a target, its text the group's and its letter in panel order. */
function panelAnchors(group: FigureGroupNode, text: string, anchors: Anchors): void {
  let index = 0
  for (const child of group.children) {
    const caption = captionOf(child) ?? captionedFence(child)?.caption
    if (child.type === 'figure_group' || (child.type !== 'table' && caption === undefined)) continue
    const id = attributesAct(child) ? child.attrs?.id : undefined
    if (id !== undefined) anchors.take(id, child, `${text}${panelLetter(index)}`, caption === undefined ? '' : captionTitle(caption))
    index++
  }
}

/**
 * Number captions before reading heading text, while heading ids keep precedence over caption hosts, unless an authored id
 * of both makes the document order decide. The text of a heading is read only where a cross-reference may point at it.
 */
function numberedXrefAnchors(walk: Walk): Anchors {
  const numbered = walk.captions.length === 0 ? null : new Anchors(walk.idOrder)
  if (numbered !== null) numberCaptions(walk, numbered)
  const anchors = new Anchors(walk.idOrder)
  for (const heading of walk.headings) {
    const id = headingId(heading)
    if (id !== undefined) anchors.take(id, heading, walk.xrefs.length === 0 ? '' : writtenText(heading.children))
  }
  if (numbered !== null) anchors.add(numbered)
  return anchors
}

/** C2-H-095, C2-H-096: a cross-reference resolves against the ids of headings and of numbered captions. */
export function resolveXrefs(walk: Walk): void {
  const { texts: anchors, titles } = numberedXrefAnchors(walk)
  for (const id of anchors.keys()) walk.resolution.xrefIds.add(id)
  if (walk.xrefs.length === 0) return
  // C2-I-097: the ids match under NFC; the href names the target's own id, and the key stays as typed.
  const normalized = new Map<string, string>()
  for (const id of anchors.keys()) {
    const form = id.normalize('NFC')
    if (!normalized.has(form)) normalized.set(form, id)
  }
  for (const xref of walk.xrefs) {
    const id = normalized.get(xref.key.normalize('NFC'))
    const text = id === undefined ? undefined : anchors.get(id)
    if (id === undefined || text === undefined) {
      delete xref.href
      continue
    }
    xref.href = `#${id}`
    walk.resolution.xrefText.set(xref, text)
    const title = titles.get(id)
    if (title !== undefined) walk.resolution.xrefForms.set(xref, { title, full: title === '' ? text : `${text}: ${title}` })
  }
}
