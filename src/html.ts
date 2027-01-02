// Document assembly of spec/0.2/html.md: the sections of C2-H-026, the roundtrip templates, the footnote section's
// place and the per-block fragments; the block elements are written by html-blocks.ts.
import { SNIPPET_BUDGETS } from './snippet-marks.ts'
import { captionedFence, cloneTree, type BlockExtensionNode, type DirectiveNode, type DocumentNode, expandedBlocks, expandedNode,
  forEachSlot, type FrontmatterNode, type HeadingNode, type InlineExtensionNode, type ListItemNode, type Node } from './ast.ts'
import { type Findings } from './diagnostics.ts'
import { type DerivedBudget, startDerivedBudget } from './derived-text.ts'
import { attributes, escapeCarrierText, loss, type Render } from './html-attributes.ts'
import { attr, headingHtml, headingId, idCarriers, line } from './html-block-core.ts'
import { contentBlocks, dispatchBlocks, writeBlock } from './html-blocks.ts'
import { resumeContent } from './html-extension-output.ts'
import { authoredIds, callRenderer, rendererChannel } from './html-extensions.ts'
import { inlineHtml } from './html-inline.ts'
import {
  BodyReplay, DeferredOutput, DirectiveBody, type DirectiveContent, type NotePlacement, type PendingPart, SegmentLosses,
} from './html-placement.ts'
import type { Written } from './profile-losses.ts'
import { RenderedExtensions } from './rendered-extensions.ts'
import { liveNotes, NoteWriter, releaseLabel, writeNotes } from './html-notes.ts'
import { ReferenceLog } from './note-references.ts'
import { type Settings } from './options.ts'
import { includeMessage } from './expand.ts'
import { includedSnippets } from './included-definitions.ts'
import { PROFILES } from './render-tables.ts'
import { type Resolution } from './resolve.ts'
import { isNotesDirective } from './resolve-views.ts'
import { writeTree } from './write.ts'
import { append } from './append.ts'

function closeSections(r: Render, open: number[], level: number): void {
  for (let top = open.at(-1); top !== undefined && top >= level; top = open.at(-1)) {
    open.pop()
    line(r, open.length, '</section>')
  }
}

function sectionAttributes(r: Render, node: HeadingNode, id: string | undefined): string {
  if (r.settings.roundtrip) return attributes(r, null, { structural: idCarriers(r, node), id: id ?? null })
  // Without the carriers of `roundtrip` a section carries its id and nothing else.
  return id === undefined ? '' : ` id="${attr(r, 'id', id)}"`
}

/** C2-H-026, C2-H-027: a top-level heading opens a section that carries its id. */
function openSection(r: Render, node: HeadingNode, open: number[]): void {
  closeSections(r, open, node.level)
  const id = headingId(node)
  line(r, open.length, `<section${sectionAttributes(r, node, id)}>`)
  open.push(node.level)
  line(r, open.length, headingHtml(r, node, true))
}

/**
 * C2-H-178, C2-H-179: under `roundtrip` a run of abbreviation definitions is one template that holds the run as the
 * canonical writer spells it, escaped as text. C2-H-181: what the writer cannot spell is reported as a render loss.
 */
function writeTemplate(r: Render, document: DocumentNode, nodes: readonly Node[], level: number): void {
  const run = nodes.flatMap((node) => (node.type === 'abbreviation_def' ? [node] : []))
  const written = writeTree({ type: 'document', astVersion: document.astVersion, children: run }, undefined)
  for (const entry of written.diagnostics) loss(r, run[0] ?? null, entry.code, entry.message)
  const source = written.source.endsWith('\n') ? written.source.slice(0, -1) : written.source
  // C2-H-172: the template text is data for a reader and keeps its bidirectional controls.
  line(r, level, `<template data-carve-abbreviations>${escapeCarrierText(source)}</template>`)
}

/**
 * C2-I-098: an abbreviation in a definition is its term as text in the template, which holds no abbreviation
 * definition; the reader applies the document's abbreviations again.
 */
function plainAbbreviations(nodes: Node[], document: DocumentNode): void {
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    if (node.type === 'abbreviation') nodes[at] = { type: 'text', value: node.key }
    else forEachSlot(node, (children) => { plainAbbreviations(children as Node[], document) }, undefined, document.extensions)
  }
  for (let at = nodes.length - 1; at > 0; at--) {
    const before = nodes[at - 1]!
    const node = nodes[at]!
    if (before.type === 'text' && node.type === 'text' && Object.keys(before).length === 2 && Object.keys(node).length === 2) {
      before.value += node.value
      nodes.splice(at, 1)
    }
  }
}

/**
 * C2-H-216: under `roundtrip` a run of snippet definitions is one template that holds the run as the canonical writer
 * spells it, one blank line between two definitions. A run with a definition of an included file carries the scope.
 */
function writeSnippetTemplate(r: Render, document: DocumentNode, run: readonly Node[], level: number,
  own: ReadonlySet<Node> | null): void {
  const children = cloneTree(run) as DocumentNode['children']
  plainAbbreviations(children, document)
  const written = writeTree({ type: 'document', astVersion: document.astVersion, children }, undefined)
  for (const entry of written.diagnostics) loss(r, run[0] ?? null, entry.code, entry.message)
  const source = written.source.endsWith('\n') ? written.source.slice(0, -1) : written.source
  const scope = own !== null && run.some((node) => !own.has(node)) ? ' data-carve-snippet-scope="include"' : ''
  line(r, level, `<template data-carve-snippets${scope}>${escapeCarrierText(source)}</template>`)
}

/** C2-H-226: write the block as Carve, keeping later YAML openers typed even in an isolated template. */
function writeFrontmatter(r: Render, document: DocumentNode, node: FrontmatterNode, level: number): void {
  const written = writeTree({ type: 'document', astVersion: document.astVersion, children: [node] }, undefined)
  for (const entry of written.diagnostics) loss(r, node, entry.code, entry.message)
  const block = written.source.replace(/\n$/, '')
  const source = node === document.children[0] ? block : block.replace(/^---\n/, '---yaml\n')
  line(r, level, `<template data-carve-frontmatter>${escapeCarrierText(source)}</template>`)
}

/** The end of the run of abbreviation definitions that starts at `start`. */
function runEnd(children: readonly Node[], start: number, own: ReadonlySet<Node> | null): number {
  let end = start
  while (children[end]?.type === 'abbreviation_def' && (own === null || own.has(children[end]!))) end++
  return end
}

/** Writes the blocks of the document; C2-H-093: the footnote section stands at a top-level directive or at the end. */
/** The end of the run of definitions at `index` that a `roundtrip` template holds, written, or `index` for none. */
function writeTemplateRun(r: Render, document: DocumentNode, children: readonly Node[], index: number, level: number,
  own: ReadonlySet<Node> | null): number {
  const node = children[index]!
  if (node.type === 'frontmatter' && (own === null || own.has(node))) {
    writeFrontmatter(r, document, node, level)
    return index + 1
  }
  let end = index
  if (node.type === 'snippet_definition') {
    while (children[end]?.type === 'snippet_definition') end++
    writeSnippetTemplate(r, document, children.slice(index, end), level, own)
  } else if (node.type === 'abbreviation_def' && (own === null || own.has(node))) {
    end = runEnd(children, index, own)
    writeTemplate(r, document, children.slice(index, end), level)
  }
  return end
}

function inactiveContent(node: InlineExtensionNode | BlockExtensionNode): readonly Node[] {
  if (node.type === 'inline_extension' && !node.name.includes('.')) return node.children
  return node.fallback ?? node.children
}

function pendingExtension(r: Render, node: InlineExtensionNode | BlockExtensionNode, pending: Node[]): boolean {
  const fence = captionedFence(node)
  if (!rendererChannel(r, node)) {
    if (fence) pending.push(fence.caption)
    else append(pending, inactiveContent(node))
    return false
  }
  if (!fence) return containsLiveNote(node, r.resolution.noteOf, r.document.extensions)
  // C2-X-082: the host owns the caption, including any renderer within it.
  const { caption, ...code } = fence
  pending.push(caption)
  return containsLiveNote(code, r.resolution.noteOf, r.document.extensions)
}

// A later renderer may still drop a reference or return an edited note.
// Only those dependencies require us to postpone the section.
function pendingNotes(r: Render, children: readonly Node[], start: number): boolean {
  if (!Object.keys(r.settings.renderers).length) return false
  const pending = children.slice(start)
  for (const node of pending) {
    if (node.type === 'footnote') continue
    if (node.type === 'block_extension' || node.type === 'inline_extension') {
      if (pendingExtension(r, node, pending)) return true
      continue
    }
    forEachSlot(node, parts => { for (const child of parts) pending.push(child) }, undefined, r.document.extensions)
  }
  return false
}

function placeNotes(r: Render, node: DirectiveNode, level: number, children: readonly Node[], index: number): void {
  if (!liveNotes(r).length) {
    releaseLabel(r, node)
    writeBlock(r, node.type, node, level)
    return
  }
  const pending = pendingNotes(r, children, index + 1)
  if (!pending && !pendingNotes(r, [node], 0)) return writePlacement(r, node, level)
  startPlacement(r, node, level)
  if (!pending || !liveNotes(r).length) finishPlacement(r)
}

function writePlacement(r: Render, node: DirectiveNode, level: number): void {
  const previous = r.out
  r.out = ''
  dispatchBlocks(r, node.children, level)
  const content: DirectiveContent = { html: r.out }
  if (node.title !== undefined) content.title = inlineHtml(r, node.title)
  r.out = previous
  writeNotes(r, level, node, content)
}

// Any part can still cancel the section. Call the renderers in output order,
// but hold what they write until the surviving references are known.
function startPlacement(r: Render, node: DirectiveNode, level: number): void {
  const later = new DeferredOutput(r.losses)
  const previous = r.out
  const placement: NotePlacement = { node, level, offset: previous.length, lossStart: 0, deferred: later,
    body: { html: '', losses: new SegmentLosses(r.losses, r.losses.entries.length) },
    notes: new NoteWriter(r, level + 2, later), canceled: false }
  r.notePlacement = placement
  const directive = r.directiveBody = new DirectiveBody(later.add(() => placement.canceled ? '  ' : ''))
  const from = r.extensions.position()
  placement.body = capture(r, () => { dispatchBlocks(r, node.children, level) })
  placement.returned = [from, r.extensions.position()]
  delete r.directiveBody
  if (directive.depthRead) placement.replay = directive
  const { title } = node
  if (title !== undefined) placement.title = capture(r, () => { r.out = inlineHtml(r, title) })
  if (liveNotes(r).length) placement.notes.collect()
  r.out = previous
  placement.lossStart = r.losses.entries.length
}

function capture(r: Render, write: () => void): PendingPart {
  const start = r.losses.entries.length
  r.out = ''
  write()
  return { html: r.out, losses: new SegmentLosses(r.losses, start) }
}

// Renderers that read the depth wrote for the section, whose body stands one
// level higher than that of the ordinary directive.
function rewriteBody(r: Render, placement: NotePlacement, first: DirectiveBody): void {
  const { extensionIds } = r
  r.bodyReplay = new BodyReplay(first)
  if (placement.returned !== undefined) r.extensions.discard(...placement.returned)
  placement.body = capture(r, () => { dispatchBlocks(r, placement.node.children, placement.level + 1) })
  delete r.bodyReplay
  r.extensionIds = extensionIds
}

function finishPlacement(r: Render, fragments?: string[]): void {
  const placement = r.notePlacement
  if (!placement) return
  const { node, level, offset, positions, deferred, notes } = placement
  const suffixLosses = new SegmentLosses(r.losses, placement.lossStart)
  const document = r.out
  notes.complete()
  if (!liveNotes(r).length) {
    placement.canceled = true
    releaseLabel(r, node)
    if (placement.replay) rewriteBody(r, placement, placement.replay)
  }
  delete r.notePlacement
  r.out = ''
  writeNotes(r, level, node, fillContent(placement), notes)
  const output = r.out
  r.out = document.slice(0, offset) + output + deferred.fill(document.slice(offset), suffixLosses)
  if (!fragments) return
  for (const [owner, at] of positions ?? []) {
    const fragment = fragments[owner] ?? ''
    fragments[owner] = fragment.slice(0, at) + output + fragment.slice(at)
  }
  fragments.forEach((value, at) => { fragments[at] = deferred.fill(value) })
}

/** The body stands before the section, but after the title of an ordinary directive. */
function fillContent({ body, title, deferred, canceled }: NotePlacement): DirectiveContent {
  const fill = (part: PendingPart): string => deferred.fill(part.html, part.losses)
  if (!title) return { html: fill(body) }
  if (canceled) return { title: fill(title), html: fill(body) }
  const html = fill(body)
  return { html, title: fill(title) }
}

function writeDocumentChild(r: Render, document: DocumentNode, children: readonly Node[], index: number,
  open: number[], own: Set<Node> | null, hasNotes: boolean, placed: boolean): { end: number, placed: boolean } {
  const node = children[index]!
  const end = r.settings.roundtrip ? writeTemplateRun(r, document, children, index, open.length, own) : index
  if (end > index) return { end, placed }
  if (node.type === 'heading' && r.settings.sections) openSection(r, node, open)
  else if (isNotesDirective(node) && hasNotes && !placed) {
    placeNotes(r, node, open.length, children, index)
    placed = true
  } else writeBlock(r, node.type, node, open.length)
  return { end: index + 1, placed }
}

function writePlainDocument(r: Render, document: DocumentNode, children: readonly Node[], open: number[],
  own: Set<Node> | null, hasNotes: boolean): boolean {
  let placed = false
  for (let index = 0; index < children.length; index++) {
    const node = children[index]
    if (node === undefined) break
    const end = r.settings.roundtrip ? writeTemplateRun(r, document, children, index, open.length, own) : index
    if (end > index) index = end - 1
    else if (node.type === 'heading' && r.settings.sections) openSection(r, node, open)
    else if (isNotesDirective(node) && hasNotes && !placed) {
      placed = true
      placeNotes(r, node, open.length, children, index)
    } else writeBlock(r, node.type, node, open.length)
  }
  return placed
}

function recordFragment(fragments: string[], owner: number, output: string): void {
  if (owner < 0) {
    for (let at = 0; at < fragments.length; at++) fragments[at] = (fragments[at] ?? '') + output
  } else fragments[owner] = (fragments[owner] ?? '') + output
}

function containsLiveNote(root: Node, references: Pick<ReadonlySet<Node>, 'has'>, extensions?: DocumentNode['extensions']): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (references.has(node)) return true
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, extensions)
  }
  return false
}

/** Document-level endnotes stay with their first live reference when later blocks arrive. */
function noteOwner(r: Render, document: DocumentNode, rootOwners?: readonly number[]): number {
  const references = new Set<Node>()
  for (const note of liveNotes(r)) for (const ref of note.refs) if (ref.owner === 0) references.add(ref.node)
  const index = document.children.findIndex((node) => containsLiveNote(node, references, document.extensions))
  return index < 0 ? 0 : rootOwners?.[index] ?? index
}

/** A section's final closer belongs to its heading, not whichever paragraph happened to be last. */
function sectionOwner(document: DocumentNode, rootOwners?: readonly number[]): number {
  const index = document.children.findIndex((node) => node.type === 'heading')
  return index < 0 ? 0 : rootOwners?.[index] ?? index
}

function placementPositions(fragments: readonly string[], owner: number): [number, number][] {
  if (owner < 0) return fragments.map((fragment, at) => [at, fragment.length])
  return [[owner, fragments[owner]?.length ?? 0]]
}

function writeFragmentDocument(r: Render, document: DocumentNode, children: readonly Node[], open: number[],
  own: Set<Node> | null, hasNotes: boolean, fragments: string[], rootOwners?: readonly number[]): void {
  let placed = false
  const owners = children === document.children ? rootOwners ?? null
    : document.children.flatMap((node, index) => flowOf(r, document, node).map(() => rootOwners?.[index] ?? index))
  for (let index = 0; index < children.length; index++) {
    const start = r.out.length
    const owner = owners?.[index] ?? index
    const result = writeDocumentChild(r, document, children, index, open, own, hasNotes, placed)
    if (!placed && result.placed && r.notePlacement) {
      r.notePlacement.positions = placementPositions(fragments, owner)
    }
    placed = result.placed
    index = result.end - 1
    recordFragment(fragments, owner, r.out.slice(start))
  }
  const closing = r.out.length
  closeSections(r, open, 0)
  if (r.out.length > closing) recordFragment(fragments, sectionOwner(document, rootOwners), r.out.slice(closing))
  const notes = r.out.length
  if (hasNotes && !placed) writeNotes(r, 0, null)
  if (r.out.length > notes) recordFragment(fragments, noteOwner(r, document, rootOwners), r.out.slice(notes))
}

/** The open sections a diff writes the blocks of a fragment in. */
export const FRAGMENT_DEPTHS = new WeakMap<DocumentNode, number>()

/** C2-N-077: under a profile without includes their blocks are not written. C2-H-222: a diff is not imported. */
function writesIncludedTemplates(r: Render, document: DocumentNode): boolean {
  return r.settings.roundtrip && !FRAGMENT_DEPTHS.has(document) &&
    (PROFILES.get(r.settings.profile)?.allowedBlock?.includes('include') ?? true)
}

/**
 * C2-N-075: what stands in the flow for a child of the document. C2-H-187: a template is read only there, so the snippet
 * definitions of an include in a container follow the outermost block, where `flatten` writes them too (C2-T-047).
 */
function flowOf(r: Render, document: DocumentNode, child: Node): readonly Node[] {
  const nodes = expandedNode(child)
  if (!writesIncludedTemplates(r, document)) return nodes
  return nodes.flatMap((node) => node.type === 'snippet_definition' ? [node] : [node, ...includedSnippets(node, document.extensions)])
}

function flow(r: Render, document: DocumentNode): readonly Node[] {
  if (!writesIncludedTemplates(r, document)) return expandedBlocks(document.children)
  const nodes = document.children.flatMap((node) => flowOf(r, document, node))
  return nodes.length === document.children.length && nodes.every((node, at) => node === document.children[at]) ? document.children : nodes
}

function writeDocument(r: Render, document: DocumentNode, fragments?: string[], rootOwners?: readonly number[]): void {
  // No heading closes a section of level -1.
  const open = Array<number>(FRAGMENT_DEPTHS.get(document) ?? 0).fill(-1)
  const hasNotes = r.resolution.notes.length > 0
  const children = flow(r, document)
  // C2-N-079: the template covers the definitions of the document, and those of an included file get none.
  const own = children === document.children ? null : new Set<Node>(document.children)
  // The ordinary render keeps its original loop, with no per-block fragment bookkeeping.
  if (fragments === undefined) {
    const placed = writePlainDocument(r, document, children, open, own, hasNotes)
    closeSections(r, open, 0)
    if (hasNotes && !placed) writeNotes(r, 0, null)
  } else writeFragmentDocument(r, document, children, open, own, hasNotes, fragments, rootOwners)
}

/** C2-N-079: an import of roundtrip HTML cannot recover the directive of an expanded include that no other one holds. */
function reportExpanded(r: Render, document: DocumentNode): void {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'include' && node.children !== undefined) {
      loss(r, node, 'include-expanded-roundtrip', includeMessage('include-expanded-roundtrip', { path: node.path }))
      continue
    }
    const below: Node[] = []
    forEachSlot(node, (nodes) => { append(below, nodes) }, undefined, document.extensions)
    for (let at = below.length - 1; at >= 0; at--) pending.push(below[at]!)
  }
}

export interface RenderedDocument {
  noteSection: Render['noteSection']
  html: string
  losses: Findings
  written: Written
}

/**
 * The HTML fragment of a resolved tree (C2-H-001). `losses` takes the losses of the render; `bidi` is
 * false where its text nodes are known to hold no bidirectional control (C2-H-172).
 */
export function renderDocument(
  document: DocumentNode, settings: Settings, resolution: Resolution, losses: Findings, bidi: boolean, source?: string | number,
  taskLabels?: ReadonlyMap<ListItemNode, string>, fragments?: string[], rootOwners?: readonly number[],
  derived: DerivedBudget = startDerivedBudget(document), files?: ReadonlyMap<string, string>,
): RenderedDocument {
  const rule = PROFILES.get(settings.profile)
  const linksAllowed = rule === undefined ||
    ((rule.allowedInline?.includes('link') ?? true) && !(rule.deniedInline?.includes('link') ?? false))
  const r: Render = {
    settings, resolution, taskLabels, out: '', count: 0, losses, linkRel: rule?.linkRel ?? '', linksAllowed, linkDepth: 0,
    linkNotes: [], abbrDepth: 0, verse: false,
    backlinkHost: null, backlinks: '', bidi, rawEscaped: false, longDescriptions: [], extensionIds: 0,
    document, source, files, byteCursors: new Map(), snippets: SNIPPET_BUDGETS.has(document), derived, xrefTextCache: new Map(),
    silenced: new Set(),
    usedIds: Object.keys(settings.renderers).length === 0 
      ? { ids: new Set(), prefixes: new Set(), generated: new Set(), log: [] } : authoredIds(document),
    noteRefs: new ReferenceLog(),
    renderInlineExtension: (node) => resumeContent(r, callRenderer(r, node)), failedExtension: null, coreExtension: null,
    extensions: new RenderedExtensions(), blockWriter: contentBlocks,
  }
  if (settings.roundtrip) reportExpanded(r, document)
  writeDocument(r, document, fragments, rootOwners)
  finishPlacement(r, fragments)
  if (r.rawEscaped) settings.onRawEscaped?.()
  const notes = liveNotes(r).flatMap(({ definition, inline }) => definition ?? inline ?? [])
  return { html: r.out.slice(1), losses: r.losses, noteSection: r.noteSection,
    written: { notes, locate: (...place) => r.extensions.locate(...place), nameOf: r.extensions.nameOf,
      placeInside: r.extensions.placeInside, madeAt: r.extensions.madeAt } }
}
