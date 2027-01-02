// The Djot route of the hub: the djot.js parse, the tree repairs before its render, notes, alt text and breaks, and
// the rendered HTML.
import {
  type AstNode, type Definition, type Doc, type Email, HTMLRenderer, type Image, type Link, type Para, type Pos,
} from '@markup-carve/djot-importer'
import { type DocumentNode } from '../../src/index.ts'
import { urlEnd } from '../../src/inline-atoms.ts'
import { ensureForeignDepth, type ImportDiagnostic } from './kit.ts'
import { djotConstructs } from './hub-constructs.ts'
import { withDjotBlockStarts, withDroppedBlockAttributes, withVerbatimKinds } from './djot-upstream.ts'
import { PROTO_ATTRIBUTE, readDjot } from './djot-tree.ts'
import { djotBlockAttributeLosses } from './djot-block-attributes.ts'
import { djotNoteAttributeLosses, mayHaveNoteAttributeLoss } from './djot-note-attributes.ts'
import { siteFrontmatter } from './djot-frontmatter.ts'
import {
  djotNoteAltText, imageForHtml, needsSourcePositions, repairFullReferenceKeys, unresolvedReferenceOverrides, unresolvedReferences,
} from './djot-unresolved.ts'
import { djotNestedLinks } from './djot-nested-links.ts'
import { DjotNoteReferenceAttrs } from './djot-note-reference-attrs.ts'
import { repairDjotWordAttributes } from './djot-word-attributes.ts'
import { djotSpaceMarker } from './djot-space.ts'
import { mayLoseDjotWhitespace } from './djot-whitespace-loss.ts'
import { unusedMark } from './unused-mark.ts'
import { djotHeadingRefs, type DjotHeadingRefs, markDjotHeadings, renderDjotHeadingReference } from './djot-heading-refs.ts'
import {
  djotCommentFollower, djotEventOffsets, djotFootnotes, djotId, djotNoteKey, djotNotePositions, djotNotesByLabel, encodeDjotDestinations,
  isDjotBreak, pushDjotChildren, singleTerminalDjotNote,
} from './hub-djot-survival.ts'
import { escapeHtml, type Sink } from './hub-sink.ts'
import { rawBlockPlaceholder } from './hub-raw.ts'
import { isRawFormat } from './html-dom.ts'
import { append } from '../../src/append.ts'

/** An empty Djot note needs a comment to have a Carve footnote spelling. */
export function commentEmptyDjotNotes(children: DocumentNode['children']): DocumentNode['children'] {
  for (const node of children) {
    if (node.type === 'footnote' && node.children.length === 0) {
      node.children.push({ type: 'comment', form: 'line', value: '' })
    }
  }
  return children
}

function djotFootnoteNodes(children: DocumentNode['children']):
  { byKey: Map<string, DocumentNode['children'][number]>, blocks: number } {
  const byKey = new Map<string, DocumentNode['children'][number]>()
  let blocks = 0
  for (const node of children) {
    if (node.type === 'footnote') byKey.set(node.key, node)
    else blocks++
  }
  return { byKey, blocks }
}

export function restoreDjotNotes(children: DocumentNode['children'], positions: readonly { key: string, before: number, at: number }[]):
  DocumentNode['children'] {
  if (positions.length === 0) return children
  const { byKey, blocks } = djotFootnoteNodes(children)
  if (byKey.size === 0) return children
  const ordered = positions.filter(entry => entry.before <= blocks && byKey.has(entry.key))
    .sort((a, b) => a.before - b.before || a.at - b.at)
  const moving = new Set(ordered.map(entry => entry.key))
  const flow: DocumentNode['children'] = []
  let placed = 0
  let passed = 0
  for (const node of children) {
    if (node.type === 'footnote' && moving.has(node.key)) continue
    if (node.type !== 'footnote') {
      while (ordered[placed] !== undefined && ordered[placed]!.before <= passed) {
        flow.push(byKey.get(ordered[placed]!.key)!)
        placed++
      }
      passed++
    }
    flow.push(node)
  }
  for (; placed < ordered.length; placed++) flow.push(byKey.get(ordered[placed]!.key)!)
  return flow
}

function unmatchedDjotCode(node: object, positioned: boolean, kind: boolean | undefined): boolean {
  if (positioned) {
    const pos = 'pos' in node ? node.pos as Pos | undefined : undefined
    return pos !== undefined && pos.start.offset === pos.end.offset
  }
  return kind === true
}

function stripDjotMetadata(node: object, inNote: boolean): void {
  // carve#7053: a note heading keeps its Djot id; Carve generates note heading ids after the body's (C2-H-025).
  if ('autoAttributes' in node && !(inNote && Reflect.get(node, 'tag') === 'heading')) {
    Reflect.deleteProperty(node, 'autoAttributes')
  }
  if ('pos' in node) (node as { pos: Pos | undefined }).pos = undefined
}

function prepareDjotTree(root: object, kinds: readonly boolean[], positioned: boolean, strip = true,
  sentinel?: string, whitespaceLosses?: ImportDiagnostic[]): WeakSet<object> {
  const unmatched = new WeakSet<object>()
  const notes = positioned || sentinel !== undefined ? djotFootnotes(root) : []
  const pending: unknown[] = [root, ...notes]
  // Root is popped last, so every node before it belongs to a note.
  let inNote = notes.length > 0
  let code = 0
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if ('tag' in node && node.tag === 'verbatim') markUnmatchedDjotCode(node, kinds[code++], positioned, unmatched)
    if (sentinel !== undefined) markDjotCommentFollowers(node, sentinel)
    if (node === root) inNote = false
    if (strip) stripDjotMetadata(node, inNote)
    pushDjotChildren(pending, node, whitespaceLosses)
  }
  return unmatched
}

function markUnmatchedDjotCode(node: object, kind: boolean | undefined, positioned: boolean,
  unmatched: WeakSet<object>): void {
  if ('text' in node && node.text === '' && unmatchedDjotCode(node, positioned, kind)) unmatched.add(node)
}

/** Inside these the bridge keeps a leading space, and an authored one is legal, so only block starts are marked. */
const DJOT_INLINE_CONTAINERS: ReadonlySet<string> = new Set(['link', 'image', 'span', 'emph', 'strong', 'mark',
  'superscript', 'subscript', 'insert', 'delete', 'double_quoted', 'single_quoted'])

function markDjotCommentFollowers(node: object, sentinel: string): void {
  const children: unknown = Reflect.get(node, 'children')
  if (!Array.isArray(children)) return
  const inline = DJOT_INLINE_CONTAINERS.has(Reflect.get(node, 'tag') as string)
  for (let at = 0; at < children.length; at++) {
    const child: unknown = children[at]
    if ((at === 0 ? !inline : isDjotBreak(children[at - 1])) && djotCommentFollower(child)) {
      child.text = sentinel + child.text
    }
  }
}

interface InTags { inTags: (tag: string, node: unknown, newlines: number, extra: Record<string, string>) => string }

/** A tight Djot list omits p tags, but a definition still needs them to carry separate paragraphs through HTML. */
function djotDefinition(node: Definition, renderer: HTMLRenderer): string {
  let paragraphs = 0
  for (const child of node.children) {
    if (child.tag === 'para') paragraphs++
    if (paragraphs === 2) break
  }
  if (paragraphs < 2) return renderer.inTags('dd', node, 2)
  // The pinned renderer's renderChildren honors a local tight flag and restores the enclosing list's setting.
  const expanded = { ...node, tight: false }
  return renderer.inTags('dd', expanded, 2)
}

/** The spacing carrier of a tight Djot list. */
function djotTight(node: { tight: boolean }): Record<string, string> {
  return node.tight ? { 'data-carve-tight': '' } : {}
}

/** Tight-list paragraphs still need an element when their attributes must cross the HTML bridge. */
function djotParagraph(node: Para, renderer: HTMLRenderer, separated: WeakSet<Para>): string {
  if (separated.has(node) || node.attributes !== undefined || node.autoAttributes !== undefined ||
      node.children.some(child => child.tag === 'raw_inline') && node.children.every(child =>
        child.tag === 'raw_inline' && isRawFormat(child.format) ||
        child.tag === 'str' && /^[\t\n\f\r ]*$/u.test(child.text) ||
        child.tag === 'soft_break')) {
    return renderer.inTags('p', node, 1)
  }
  return renderer.renderAstNodeDefault(node)
}

/** Tight-list rendering must keep paragraph boundaries inside a nested quote. */
function quotedParagraphs(doc: Doc): WeakSet<Para> {
  const separated = new WeakSet<Para>()
  const pending: AstNode[] = [doc, ...Object.values(doc.footnotes ?? {})]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined) break
    if (node.tag === 'block_quote') markQuotedParagraphs(node, separated)
    if ('children' in node) for (const child of node.children) pending.push(child)
  }
  return separated
}

function markQuotedParagraphs(node: Extract<AstNode, { tag: 'block_quote' }>, separated: WeakSet<Para>): void {
  const paragraphs = node.children.filter((child): child is Para => child.tag === 'para')
  if (paragraphs.length > 1) for (const paragraph of paragraphs) separated.add(paragraph)
}

/** Correct djot.js#162, and carry the autolink kind only where Carve reads the same URL. */
function djotEmail(node: Email, renderer: HTMLRenderer): string {
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(node.text)) return renderer.renderAstNodeDefault(node)
  const href = node.text
  const carrier = urlEnd(`${href}>`, 0, href.length + 1) === href.length ? { 'data-carve-autolink': '' } : {}
  return `${renderer.renderTag('a', node, { href, ...carrier })}${renderer.escape(node.text)}</a>`
}

const INDEX_KEY = /^(?:0|[1-9]\d*)$/u

/** Unreferenced note labels in source order; object keys put integer-like labels first, so those take positions. */
function unreferencedDjotNotes(keys: string[], index: Record<string, number>, input: string): string[] {
  const unreferenced = keys.filter(key => !Object.hasOwn(index, key))
  if (unreferenced.length < 2 || !unreferenced.some(key => INDEX_KEY.test(key))) return unreferenced
  const footnotes = readDjot(input, { sourcePositions: true }).footnotes ?? {}
  const start = (key: string): number => Object.hasOwn(footnotes, key) ? footnotes[key]!.pos?.start.offset ?? Infinity : Infinity
  return unreferenced.sort((left, right) => start(left) - start(right))
}

/**
 * Add the parsed key to generated note items after the Djot renderer has numbered every reference. djot.js leaves out
 * a note no reference reaches, which 0.1 kept (carve-js#5908), so such notes are numbered after the referenced ones.
 */
function carryDjotNoteKeys(renderer: HTMLRenderer, input: string): void {
  // The importer drops backlinks, and one it never sees cannot be mistaken for a link the author wrote.
  renderer.addBacklink = note => note
  // djot.js looks labels up on plain objects, where `constructor` is taken and `__proto__` is lost.
  renderer.footnoteIndex = Object.create(null) as Record<string, number>
  renderer.renderNotes = notes => {
    for (const key of unreferencedDjotNotes(Object.keys(notes), renderer.footnoteIndex, input)) {
      renderer.footnoteIndex[key] = renderer.nextFootnoteIndex++
    }
    const rendered = new Map(Object.entries(notes).map(([key, note]) => [key, renderer.renderChildren(note)]))
    const items = Object.entries(renderer.footnoteIndex).sort(([, left], [, right]) => left - right).map(([key, number]) =>
      `<li id="fn${number}" data-carve-footnote-label="${escapeHtml(djotNoteKey(key))}">\n` +
      `${renderer.addBacklink(rendered.get(key) ?? '', number)}</li>\n`)
    return `<section role="doc-endnotes">\n<hr>\n<ol>\n${items.join('')}</ol>\n</section>\n`
  }
}

function watchDjotAttributes(renderer: HTMLRenderer, sink: Sink): void {
  const renderAttributes = renderer.renderAttributes.bind(renderer)
  renderer.renderAttributes = (node, extra) => {
    const reference = 'tag' in node && node.tag === 'footnote_reference'
    // An authored id replaces the generated one, which would otherwise win as the first of two.
    const id = reference ? djotId(node.attributes) : undefined
    const rendered = renderAttributes(node, id === undefined ? extra : { ...extra, id })
    if ((!reference || node.attributes !== undefined) && /footnote|doc-/iu.test(rendered)) {
      sink.djotNoteLikeMarkup = true
    }
    const marker = reference ? sink.djotNoteAttrs?.marker(node) ?? '' : ''
    return rendered.replaceAll(` ${PROTO_ATTRIBUTE}="`, ' __proto__="') + marker
  }
}

/** Parse Djot, with source positions when asked or when an unresolved reference needs them for its spelling. */
function parseDjotInput(input: string, positioned: boolean, hasCodeMark: boolean): {
  parsed: { value: Doc, kinds: readonly boolean[] }, positioned: boolean
} {
  positioned ||= /\]\[[^\]\n]*\{/u.test(input)
  const parsed = !positioned && hasCodeMark
    ? withVerbatimKinds(() => readDjot(input))
    : { value: readDjot(input, { sourcePositions: positioned }), kinds: [] }
  if (positioned || !input.includes('][') || !needsSourcePositions(parsed.value, input)) return { parsed, positioned }
  return { parsed: { value: readDjot(input, { sourcePositions: true }), kinds: [] }, positioned: true }
}

/** djot.js writes the note section only after a reference; a document whose notes are all unreferenced adds it. */
function renderDjot(renderer: HTMLRenderer, doc: Doc): string {
  const html = renderer.render(doc)
  if (renderer.nextFootnoteIndex > 1 || Object.keys(doc.footnotes ?? {}).length === 0) return html
  return html + renderer.renderNotes(doc.footnotes)
}

type DjotInline = Image['children'][number]

/** Unresolved references take the carrier spelling; other images drop note references from their alt text. */
function djotReferenceOverrides(unresolved: ReturnType<typeof unresolvedReferences> | undefined, altCarrier: string):
  { link?: (node: Link, renderer: HTMLRenderer) => string, image: (node: Image, renderer: HTMLRenderer) => string } {
  const carriers = unresolvedReferenceOverrides(unresolved, altCarrier)
  const image = carriers.image
  if (image === undefined) return { ...carriers, image: (node, renderer) => djotImageAlt(node, renderer, altCarrier) }
  return { ...carriers, image: (node, renderer) => unresolved?.has(node) === true
    ? image(node, renderer) : djotImageAlt(node, renderer, altCarrier) }
}

/** The 0.1 importer read image alt text without note references; djot.js writes their labels into it. */
function djotImageAlt(node: Image, renderer: HTMLRenderer, altCarrier: string): string {
  const image = imageForHtml(node, altCarrier)
  if (!hasDjotNoteReference(image.children)) return renderer.renderAstNodeDefault(image)
  return renderer.renderAstNodeDefault({ ...image, children: withoutDjotNoteReferences(image.children) })
}

/** Use a carrier name absent from the source, so an authored attribute with that name keeps its own meaning. */
function unusedAttributeName(input: string, base: string): string {
  if (!input.toLowerCase().includes(base)) return base
  const used = new Set((input.match(new RegExp(`${base}(?:-[0-9]+)?`, 'giu')) ?? []).map(name => name.toLowerCase()))
  for (let index = 0; ; index++) {
    const candidate = `${base}-${index}`
    if (!used.has(candidate)) return candidate
  }
}

function hasDjotNoteReference(children: readonly DjotInline[]): boolean {
  return children.some(child => child.tag === 'footnote_reference'
    || ('children' in child && hasDjotNoteReference(child.children as DjotInline[])))
}

function withoutDjotNoteReferences(children: readonly DjotInline[]): DjotInline[] {
  return children.flatMap(child => {
    // Djot keeps an escaped punctuation mark in a note label's text. In an image alt it is visible text, even though
    // ordinary note references are omitted by the 0.1 import convention.
    if (child.tag === 'footnote_reference') {
      const text = djotNoteAltText(child.text)
      return text === '' ? [] : [{ tag: 'str', text }]
    }
    return 'children' in child ? [{ ...child, children: withoutDjotNoteReferences(child.children as DjotInline[]) } as DjotInline] : [child]
  })
}

/** The last hard break of each paragraph and heading, which the HTML reading trims as a `<br>` at a block edge. */
function trailingDjotBreaks(root: object): WeakSet<object> {
  const breaks = new WeakSet<object>()
  const pending: unknown[] = [root, ...djotFootnotes(root)]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    const tag = Reflect.get(node, 'tag') as unknown
    if (tag === 'para' || tag === 'heading') {
      const last = lastDjotInline(node)
      if (last !== undefined && Reflect.get(last, 'tag') === 'hard_break') breaks.add(last)
      continue
    }
    pushDjotChildren(pending, node)
  }
  return breaks
}

function lastDjotInline(node: object): object | undefined {
  let last: unknown = node
  for (let children = Reflect.get(node, 'children') as unknown; Array.isArray(children) && children.length > 0;
    children = Reflect.get(last as object, 'children') as unknown) last = children.at(-1) as unknown
  return last === node || last === null || typeof last !== 'object' ? undefined : last
}

/** A comment after a trailing break keeps it in the block; `dropBreakMarks` removes the comment again. */
interface BreakMarks { breaks: WeakSet<object>, mark: string }

/** The marker is a comment the input does not spell, so no authored raw inline is mistaken for it. */
function djotBreakMarkTargets(input: string, doc: object): BreakMarks | undefined {
  if (!input.includes('\\')) return undefined
  return { breaks: trailingDjotBreaks(doc), mark: `<!--${unusedMark(input, 'carve-hub-break')}-->` }
}

export function dropBreakMarks(children: readonly unknown[], mark: string): void {
  for (const child of children) {
    if (child === null || typeof child !== 'object') continue
    const type = Reflect.get(child, 'type') as unknown
    const inner = Reflect.get(child, 'children') as unknown
    if (type === 'paragraph' || type === 'heading') dropLastBreakMark(child, mark)
    else if (Array.isArray(inner)) dropBreakMarks(inner, mark)
  }
}

function dropLastBreakMark(block: object, mark: string): void {
  for (let children = Reflect.get(block, 'children') as unknown; Array.isArray(children) && children.length > 0;) {
    const last = children.at(-1) as unknown
    if (last === null || typeof last !== 'object') return
    if (children.length > 1 && Reflect.get(last, 'type') === 'raw_inline' && Reflect.get(last, 'value') === mark
      && Reflect.get(children.at(-2) as object, 'type') === 'hard_break') {
      children.pop()
      return
    }
    children = Reflect.get(last, 'children') as unknown
  }
}

type DjotDoc = ReturnType<typeof readDjot>
interface DjotParse { parsed: { value: DjotDoc, kinds: readonly boolean[] }, positioned: boolean,
  positions: { key: string, before: number, at: number }[] }

/** Note placement reads top-level offsets from the event stream; the positioned parse is the fallback. */
function parseDjotNotes(input: string, notePositions: boolean, positioned: boolean): DjotParse {
  const comments = input.includes('{%')
  const ranges = input.includes('comment-start') && input.includes('comment-end')
  if (notePositions && !positioned) {
    const { value, starts } = withDjotBlockStarts(() => readDjot(input))
    repairFullReferenceKeys(value, input)
    const byLabel = djotNotesByLabel(djotFootnotes(value))
    const offsets = input.includes('][') && needsSourcePositions(value, input) ? undefined : djotEventOffsets(value, byLabel, starts, input)
    if (offsets !== undefined) {
      return { parsed: { value, kinds: [] }, positioned, positions: djotNotePositions(value, byLabel, comments, ranges, input, offsets) }
    }
  }
  const { parsed, positioned: located } = parseDjotInput(input, positioned || notePositions, input.includes('`'))
  repairFullReferenceKeys(parsed.value, input)
  const positions = notePositions
    ? djotNotePositions(parsed.value, djotNotesByLabel(djotFootnotes(parsed.value)), comments, ranges, input) : []
  return { parsed, positioned: located, positions }
}

function djotSpaceSentinel(body: string, input: string, sink: Sink): string | undefined {
  if (!body.includes('{%')) return undefined
  const sentinel = djotSpaceMarker(input)
  if (sentinel !== undefined) sink.djotSentinel = sentinel
  return sentinel
}

/** Word attributes as 0.1.17 reads them; an unpositioned tree gets a positioned parse only when the repair needs it. */
function repairDjotWords(doc: DjotDoc, input: string, positioned: boolean): void {
  repairDjotWordAttributes([doc, ...djotFootnotes(doc)], input, positioned ? undefined : () => {
    const twin = readDjot(input, { sourcePositions: true })
    return [twin, ...djotFootnotes(twin)]
  })
}

/** The normal preparation walk omits detached notes when they need no metadata, so inspect those separately. */
function finishDjotWhitespaceLosses(doc: DjotDoc, sink: Sink, losses: ImportDiagnostic[] | undefined,
  positioned: boolean, sentinel: string | undefined): void {
  if (losses === undefined) return
  if (!positioned && sentinel === undefined) {
    const pending: unknown[] = [...djotFootnotes(doc)]
    while (pending.length > 0) {
      const node = pending.pop()
      if (node !== null && typeof node === 'object') pushDjotChildren(pending, node, losses)
    }
  }
  if (losses.length > 0) append(sink.losses ??= [], losses)
}

function djotUnresolved(doc: DjotDoc, input: string, sink: Sink): ReturnType<typeof unresolvedReferences> | undefined {
  if (!input.includes('][')) return undefined
  const losses: ImportDiagnostic[] = []
  const references = unresolvedReferences(doc, input, losses)
  if (losses.length > 0) append(sink.losses ??= [], losses)
  return references
}

/** A Djot input parsed by djot.js and repaired for its render, with what the render overrides read. */
interface PreparedDjot {
  input: string
  doc: DjotDoc
  altCarrier: string
  headingRefs: DjotHeadingRefs | undefined
  unresolved: ReturnType<typeof djotUnresolved>
  unmatched: WeakSet<object>
  marks: BreakMarks | undefined
  separated: WeakSet<Para>
}

/** Parses `input` with djot.js and repairs the tree before its render, recording what the HTML cannot carry in `sink`. */
function prepareDjot(input: string, sink: Sink): PreparedDjot {
  const originalInput = input
  const altCarrier = unusedAttributeName(input, 'data-carve-djot-alt')
  sink.djotAltCarrier = altCarrier
  const envelope = siteFrontmatter(input)
  if (envelope !== undefined) { sink.format = 'yaml'; sink.value = envelope.value; input = envelope.body }
  const sentinel = djotSpaceSentinel(input, originalInput, sink)
  // Detached footnotes and table captions can reorder code nodes relative to the event stream.
  const hasCodeMark = input.includes('`')
  const notePositions = input.includes('[^') && !singleTerminalDjotNote(input)
  const hasNoteAttrs = input.includes('[^') && input.includes('{')
  const { value: { parsed, positioned, positions }, dropped } = withDroppedBlockAttributes(() => parseDjotNotes(input, notePositions,
    sink.constructs !== undefined || hasNoteAttrs || (hasCodeMark && (input.includes('[^') || input.includes('|') || input.includes('^')))))
  const doc = parsed.value
  if (hasNoteAttrs) sink.djotNoteAttrs = new DjotNoteReferenceAttrs(doc, unusedAttributeName(input, 'data-carve-call-at'))
  ensureForeignDepth(doc, 'djot')
  const headingRefs = djotHeadingRefs(doc, input)
  sink.djotHeadingRefs = headingRefs
  const unresolved = djotUnresolved(doc, input, sink)
  const noteLosses = input.includes('{') && input.includes('[^') && mayHaveNoteAttributeLoss(doc, input)
    ? djotNoteAttributeLosses(input) : []
  const attributeLosses = [...noteLosses, ...djotBlockAttributeLosses(input, dropped, noteLosses)]
  if (attributeLosses.length > 0) sink.attributeLosses = attributeLosses
  if (input.includes('{')) repairDjotWords(doc, input, positioned)
  sink.djotNotePositions = positions
  const constructs = sink.constructs !== undefined
  const whitespaceLosses: ImportDiagnostic[] | undefined = mayLoseDjotWhitespace(input) ? [] : undefined
  const unmatched = prepareDjotTree(doc, parsed.kinds, positioned, !constructs, sentinel, whitespaceLosses)
  finishDjotWhitespaceLosses(doc, sink, whitespaceLosses, positioned, sentinel)
  if (constructs) {
    sink.constructs = [...(envelope === undefined ? [] : [{ construct: 'yaml', node: 'frontmatter', start: 0, end: envelope.end }]),
      ...djotConstructs(doc, input.length)]
    prepareDjotTree(doc, [], true)
  }
  markDjotHeadings(headingRefs)
  encodeDjotDestinations(doc)
  const marks = djotBreakMarkTargets(input, doc)
  return { input, doc, altCarrier, headingRefs, unresolved, unmatched, marks, separated: quotedParagraphs(doc) }
}

/** Carve has the delimiters `.` and `)`; the third one of Djot is written as `.` (carve-js#6958). */
function reportParenthesizedMarker(style: string, sink: Sink): void {
  (sink.losses ??= []).push({ code: 'import-element-mapped', severity: 'warning', channel: 'render-loss',
    foreignType: 'djot', message: `Djot list delimiter ${style} has no counterpart in Carve` })
}

/** The djot.js renderer with the overrides that shape what the 0.2 HTML importer reads. */
function djotRenderer(prepared: PreparedDjot, sink: Sink): HTMLRenderer {
  const { input, altCarrier, headingRefs, unresolved, unmatched, marks, separated } = prepared
  sink.djotBreakMark = undefined
  const references = djotReferenceOverrides(unresolved, altCarrier)
  const nestedLinks = djotNestedLinks(input, node => unresolved?.has(node) === true,
    node => node.reference !== undefined && headingRefs?.byKey.has(node.reference) === true)
  sink.djotNestedLinks = nestedLinks
  const link = (node: Link, htmlRenderer: HTMLRenderer): string => nestedLinks.render(node, htmlRenderer,
    () => renderDjotHeadingReference(node, htmlRenderer, headingRefs,
      () => references.link?.(node, htmlRenderer) ?? htmlRenderer.renderAstNodeDefault(node)))
  return new HTMLRenderer({ overrides: {
    para: (node, renderer) => djotParagraph(node, renderer, separated),
    raw_inline: node => `<span data-carve-raw="${escapeHtml(node.format)}">${escapeHtml(node.text)}</span>`,
    raw_block: node => `${rawBlockPlaceholder(sink, node.format, node.text)}\n`,
    definition: djotDefinition,
    ...references,
    image: (node, htmlRenderer) => renderDjotHeadingReference(node, htmlRenderer, headingRefs,
      () => references.image(node, htmlRenderer)),
    link,
    email: djotEmail,
    superscript: (node, renderer) => {
      if (hasDjotNoteReference(node.children)) sink.djotNoteLikeMarkup = true
      return renderer.renderAstNodeDefault(node)
    },
    hard_break: (node, renderer) => {
      if (marks?.breaks.has(node) !== true) return renderer.renderAstNodeDefault(node)
      sink.djotBreakMark = marks.mark
      return `<br>${marks.mark}`
    },
    // Empty Djot code has no 0.2 code spelling; keep its unmatched marker as text.
    verbatim: (node, renderer) => unmatched.has(node) ? '&#96;' : renderer.renderAstNodeDefault(node),
    bullet_list: (node, renderer) => (renderer as unknown as InTags).inTags('ul', node, 2, djotTight(node)),
    task_list: (node, renderer) => (renderer as unknown as InTags).inTags('ul', node, 2, { class: 'task-list', ...djotTight(node) }),
    // djot.js leaves out `start="0"`, which C2-B-041 keeps.
    ordered_list: (node, renderer) => {
      if (node.style?.startsWith('(')) reportParenthesizedMarker(node.style, sink)
      return (renderer as unknown as InTags).inTags('ol', node, 2, {
        ...djotTight(node),
        ...(node.start !== undefined && node.start !== 1 ? { start: String(node.start) } : {}),
        ...(node.style && !/1/u.test(node.style) ? { type: node.style.replace(/[().]/gu, '') } : {}),
        ...(node.style?.endsWith(')') && !node.style.startsWith('(') ? { 'data-delim': ')' } : {}),
      })
    },
  } })
}

/** Djot to HTML with djot.js, the reference implementation; raw content of every format is carried as in Markdown. */
export function djotHtml(input: string, sink: Sink): string {
  const prepared = prepareDjot(input, sink)
  const renderer = djotRenderer(prepared, sink)
  carryDjotNoteKeys(renderer, prepared.input)
  watchDjotAttributes(renderer, sink)
  return renderDjot(renderer, prepared.doc)
}
