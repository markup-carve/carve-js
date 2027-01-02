// GFM reference syntax is absent from micromark's HTML; carry it beside the compiled events.
import { compile } from 'micromark'
import type { CompileContext, Event, Extension, HtmlExtension, Token } from 'micromark-util-types'
import { gfm } from 'micromark-extension-gfm'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'
import { sanitizeUri } from 'micromark-util-sanitize-uri'
import { parsedEvents } from './hub-markdown-patches.ts'
import { RAW_LINE_END_SPACE } from './raw-placeholders.ts'
import { defaultTreeAdapter, parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { childNodes, type DocumentNode, type ImageNode, type Inline, type LinkNode, type LinkReferenceDefinitionNode,
  type Node } from '../../src/ast.ts'
import { foldLabel } from '../../src/ast-attributes.ts'
import { emailEnd, urlEnd } from '../../src/inline-atoms.ts'
import { isUrlAllowed } from '../../src/html-attributes.ts'
import { gfmStrikeFlanks } from './gfm-strike-flanks.ts'
import { gfmAutolinkTail } from './gfm-autolink-tail.ts'
import { within } from './gfm-table-links.ts'
import { dollarMath, dollarMathValue } from './gfm-dollar-math.ts'
import { unspelledReferences } from './html-inline.ts'
import { authoredDestination } from './authored-destinations.ts'
import { angleAutolinkHref, decodeCommonmark, decodeReferences } from './character-references.ts'
import { append } from '../../src/append.ts'

type MediaKind = 'link' | 'image' | 'autolink'
interface Media {
  kind: MediaKind
  at: number
  label: string
  href: string
  noteKey: string | undefined
  matchByOrder?: boolean
  key?: string
  /** The definition key without the escapes that keep its brackets spellable. */
  plainKey?: string
  form?: 'full' | 'collapsed' | 'shortcut'
  /** An angle autolink whose character references decode stays a link: `<...>` would read them literally. */
  keepLink?: boolean
  /** micromark writes no `title` for an explicit `""`, which the 0.1 importer kept (carve#7071). */
  emptyTitle?: boolean
}
interface PendingMedia {
  kind: 'link' | 'image'
  at: number
  end: number
  label: string
  rawLabel: string
  href?: string
  reference?: string
  form?: Media['form']
  inline: boolean
  emptyTitle?: boolean
  noteKey: string | undefined
}
interface PendingDefinition { key: string, href: string, source: string, tooltip?: string }
interface Scan {
  definitions: Map<string, LinkReferenceDefinitionNode>
  plainKeys: Map<string, string>
  definitionSources: string[]
  unresolved: PendingMedia[]
  autos: Media[]
  notes: GfmReferences['notes']
  definition: PendingDefinition | undefined
  media: PendingMedia[]
  /** Open note definitions, innermost last; GFM nests a definition inside another one. */
  openNotes: GfmReferences['notes']
  enableMath: boolean
  gfm: boolean
  containers: number
  sourced: SourcedBlock[]
}
/** A definition inside a quote or list: its source without the outer containers' line prefixes. */
interface SourcedBlock { start: number, outer: number, pending: number, cuts: [number, number][] }

const SOURCE_ON_ENTER = new Set(['definition', 'autolink'])
const SOURCE_ON_EXIT = new Set(['definitionLabelString', 'definitionDestinationString', 'definitionTitleString',
  'gfmFootnoteDefinitionLabelString', 'labelText', 'referenceString', 'resourceDestinationString', 'resourceTitle'])
const SCAN_ON_ENTER = new Set([...SOURCE_ON_ENTER, 'gfmFootnoteDefinition', 'link', 'image', 'reference', 'resource'])
const SCAN_ON_EXIT = new Set([...SOURCE_ON_EXIT, 'definition', 'definitionTitle', 'gfmFootnoteDefinition', 'link', 'image'])
const CONTAINERS = new Set(['blockQuote', 'listOrdered', 'listUnordered'])
const CONTAINER_PREFIXES = new Set(['blockQuotePrefix', 'listItemIndent'])
const LINE_ENDINGS = new Set(['lineEnding', 'lineEndingBlank'])

export interface GfmReferences {
  media: Media[]
  definitions: LinkReferenceDefinitionNode[]
  definitionSources: string[]
  notes: { key: string, sourceKey: string }[]
}

function decoded(source: string): string {
  return source.replace(/\\([!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-])/gu, '$1')
}

function identifier(key: string): string { return normalizeIdentifier(decodeCommonmark(key)).toLowerCase() }

function normalizedUrl(href: string): string {
  if (!href.includes('%')) return href
  try { return decodeURIComponent(href) } catch { return href }
}

function nodeText(nodes: readonly Inline[]): string {
  let text = ''
  for (const node of nodes) {
    if (node.type === 'image') text += node.alt ?? ''
    else if (node.type === 'soft_break' || node.type === 'hard_break') text += '\n'
    else if ('value' in node && typeof node.value === 'string') text += node.value
    else if ('children' in node && Array.isArray(node.children)) text += nodeText(node.children as Inline[])
  }
  return text
}

function htmlLabelText(nodes: readonly Html.ChildNode[]): string {
  let result = ''
  for (const node of nodes) {
    if (defaultTreeAdapter.isTextNode(node)) result += node.value
    else if (defaultTreeAdapter.isElementNode(node)) {
      if (node.tagName === 'img') result += node.attrs.find(attr => attr.name === 'alt')?.value ?? ''
      else if (node.tagName === 'br') result += '\n'
      else result += htmlLabelText(node.childNodes)
    }
  }
  return result
}

function labelMathHtml(): HtmlExtension {
  return { enter: { mathText(this: CompileContext) { this.buffer() } },
    exit: { mathText(this: CompileContext, token: Token) {
      this.resume()
      this.tag('<span>')
      this.raw(this.encode(dollarMathValue(token)?.value ?? ''))
      this.tag('</span>')
    } } }
}

// An `abbr` keeps its meaning with an angle bracket in an attribute; the hub leaves any other such tag raw.
const SEMANTIC_LABEL_TAG = /^<(\/?)(?:(b|del|em|i|ins|mark|s|strike|strong|sub|sup|u)(?:\s[^<>]*)?|(abbr)(?:\s[\s\S]*)?)>$/iu

/** The hub reads a paired semantic tag of GFM as an element and keeps every other tag raw. */
function pairedLabelTags(events: readonly Event[], source: string): Set<number> {
  const paired = new Set<number>()
  const open: { name: string, at: number }[] = []
  for (const [action, token] of events) {
    if (action !== 'exit' || token.type !== 'htmlText') continue
    const tag = SEMANTIC_LABEL_TAG.exec(source.slice(token.start.offset, token.end.offset))
    if (tag === null) continue
    const name = (tag[2] ?? tag[3]!).toLowerCase()
    const at = token.start.offset
    if (tag[1] === '') { open.push({ name, at }); continue }
    const last = open.at(-1)
    if (last?.name !== name) { open.length = 0; continue }
    paired.add(last.at).add(at)
    open.pop()
  }
  return paired
}

/** Raw HTML is a raw span in link text, so it counts as text there; alt text drops it. The tags at `elements` stay markup. */
function labelRawHtml(elements: ReadonlySet<number>, kind: PendingMedia['kind']): HtmlExtension {
  return { enter: { htmlText(this: CompileContext) { this.buffer(); this.setData('ignoreEncode', true) } },
    exit: { htmlText(this: CompileContext, token: Token) {
      this.setData('ignoreEncode')
      const value = this.resume()
      if (elements.has(token.start.offset)) this.tag(value)
      // `tag` writes nothing inside a nested image, as in the hub.
      else if (kind === 'link') this.tag(this.encode(value.replace(RAW_LINE_END_SPACE, '')))
    } } }
}

function wrappedLabelText(nodes: readonly Html.ChildNode[]): string | undefined {
  const paragraph = nodes.find(node => defaultTreeAdapter.isElementNode(node) && node.tagName === 'p')
  if (paragraph === undefined || !defaultTreeAdapter.isElementNode(paragraph)) return
  const span = paragraph.childNodes.find(node => defaultTreeAdapter.isElementNode(node) && node.tagName === 'span')
  if (span === undefined || !defaultTreeAdapter.isElementNode(span)) return
  return htmlLabelText(span.childNodes).replace(/\n\n/gu, '\n')
}

function labelExtensions(enableMath: boolean, gfmLabel: boolean): Extension[] {
  return [...(gfmLabel ? [gfm(), gfmStrikeFlanks(), gfmAutolinkTail()] : []), ...(enableMath ? [dollarMath()] : [])]
}

/** Match the imported link by what its label renders, including emphasis, entities, and image alt text. */
function renderedLabel(source: string, kind: PendingMedia['kind'], enableMath: boolean, gfmLabel: boolean): string {
  if (!/[*_`!&\\<~\n\[]/u.test(source) && (!enableMath || !source.includes('$'))) return decoded(source)
  // The wrapper keeps the label inline: a leading marker or tag opens no block, and its edge spaces stay.
  const label = `<span>${source}</span>`
  const options = { extensions: labelExtensions(enableMath, gfmLabel), allowDangerousHtml: true }
  const events = parsedEvents(label, options)
  const elements = gfmLabel ? pairedLabelTags(events, label) : new Set<number>()
  elements.add(0).add(label.length - '</span>'.length)
  const html = compile({ ...options, htmlExtensions: [labelRawHtml(elements, kind), ...(enableMath ? [labelMathHtml()] : [])] })(events)
  return wrappedLabelText(parseFragment(html).childNodes) ?? decoded(source)
}

function spellableKey(key: string): string {
  return key.replace(/[\\[\]]/gu, '\\$&')
}

function importedNoteKey(source: string): string {
  const safe = sanitizeUri(normalizeIdentifier(source).toLowerCase())
  return htmlLabelText(parseFragment(`<span>${safe}</span>`).childNodes)
}

function mediaKey(kind: MediaKind, href: string, label: string, noteKey = ''): string {
  return `${noteKey}\0${kind === 'autolink' ? 'link' : kind}\0${normalizedUrl(href)}\0${label}`
}

function enterToken(scan: Scan, token: Event[1], source: string): void {
  const media = scan.media.at(-1)
  if (token.type === 'definition') scan.definition = { key: '', href: '', source }
  else if (token.type === 'gfmFootnoteDefinition') {
    const note = { key: '', sourceKey: '' }
    scan.notes.push(note)
    scan.openNotes.push(note)
  }
  else if (token.type === 'link' || token.type === 'image') {
    scan.media.push({ kind: token.type, at: token.start.offset, end: token.end.offset,
      label: '', rawLabel: '', inline: false,
      noteKey: scan.openNotes.at(-1)?.key.toLowerCase() })
  } else if (token.type === 'reference' && media !== undefined) media.form = 'collapsed'
  else if (token.type === 'resource' && media !== undefined) { media.inline = true; media.href = '' }
  else if (token.type === 'autolink') {
    const raw = source.slice(1, -1)
    const value = decodeReferences(raw)
    const href = angleAutolinkHref(raw)
    scan.autos.push({ kind: 'autolink', at: token.start.offset, label: value, href,
      noteKey: scan.openNotes.at(-1)?.key.toLowerCase(), ...(value !== raw ? { keepLink: true } : {}) })
  }
}

/** The first definition of an identifier wins. */
function recordDefinition(scan: Scan, definition: PendingDefinition): void {
  const key = foldLabel(decodeCommonmark(definition.key))
  const id = identifier(definition.key)
  if (id === '' || scan.definitions.has(id)) return
  scan.definitions.set(id, { type: 'link_reference_definition', namespace: 'link', key: spellableKey(key),
    href: definition.href,
    ...(definition.tooltip !== undefined ? { tooltip: definition.tooltip } : {}) })
  scan.plainKeys.set(id, key)
  // These sources are parsed as GFM, which reads a CommonMark `[^x]:` definition as a note.
  if (isUrlAllowed(definition.href) && (scan.gfm || !key.startsWith('^'))) scan.definitionSources.push(definition.source)
}

function exitDefinition(scan: Scan, type: string, source: string): void {
  const definition = scan.definition
  if (definition === undefined) return
  if (type === 'definitionLabelString') definition.key = source
  else if (type === 'definitionDestinationString') {
    definition.href = authoredDestination(source)
  }
  else if (type === 'definitionTitleString') definition.tooltip = decodeCommonmark(source)
  else if (type === 'definitionTitle') definition.tooltip ??= ''
  else if (type === 'definition') {
    definition.source = source
    recordDefinition(scan, definition)
    scan.definition = undefined
  }
}

function exitMedia(scan: Scan, type: string, source: string): void {
  const media = scan.media.at(-1)
  if (media === undefined) return
  if (type === 'labelText') { media.rawLabel = source; media.label = renderedLabel(source, media.kind, scan.enableMath, scan.gfm) }
  else if (type === 'resourceDestinationString') media.href = authoredDestination(source)
  else if (type === 'referenceString') { media.reference = source; media.form = 'full' }
  else if (type === 'resourceTitle') media.emptyTitle = source.length === 2
  else if (type === media.kind) { scan.unresolved.push(media); scan.media.pop() }
}

function exitToken(scan: Scan, token: Event[1], source: string): void {
  exitDefinition(scan, token.type, source)
  const note = scan.openNotes.at(-1)
  if (note !== undefined) {
    if (token.type === 'gfmFootnoteDefinitionLabelString') {
      note.key = importedNoteKey(source)
      note.sourceKey = source
    }
    else if (token.type === 'gfmFootnoteDefinition') scan.openNotes.pop()
  }
  exitMedia(scan, token.type, source)
}

/** C2-I-078, C2-I-077: a reference label starts with neither `^` nor `@` and holds no line comment, also not in code. */
const UNSPELLABLE_LABEL = /^[@^]|[ \u00A0]%%/u

/**
 * C2-W-056, C2-B-083: a definition needs a destination, a title on one line and a label that a reference can hold.
 * A reference to another one stays an inline link (carve#7153, carve-js#5899, carve#7445, carve#7479).
 */
function spellableDefinition(definition: LinkReferenceDefinitionNode): boolean {
  return definition.href !== '' && !UNSPELLABLE_LABEL.test(definition.key) && !/[\n\r]/u.test(definition.tooltip ?? '')
}

function matchesByOrder(entry: PendingMedia): boolean { return entry.kind === 'link' && entry.rawLabel.includes('![') }

/** A link with no definition to keep still holds its place among the links with the same text and destination. */
function inlineMedia(entry: PendingMedia, href: string, emptyTitle: boolean): Media {
  return { kind: entry.kind, at: entry.at, label: entry.label, href, noteKey: entry.noteKey,
    matchByOrder: matchesByOrder(entry), ...(emptyTitle ? { emptyTitle: true } : {}) }
}

function resolveEntry(entry: PendingMedia, scan: Scan, identifiers: Map<string, string>, input: string): Media | undefined {
  if (entry.inline) return inlineMedia(entry, entry.href ?? '', entry.emptyTitle === true)
  const key = entry.form === 'full' ? entry.reference ?? '' : entry.rawLabel
  let id = identifiers.get(key)
  if (id === undefined) { id = identifier(key); identifiers.set(key, id) }
  const definition = scan.definitions.get(id)
  if (definition === undefined) return
  if (!spellableDefinition(definition)) return inlineMedia(entry, definition.href, definition.tooltip === '')
  const label = entry.label
  const alertLabel = /^!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)$/u.test(label)
  const form = entry.form ?? (alertLabel ? 'collapsed' : 'shortcut')
  return { kind: entry.kind, at: entry.at, label, href: definition.href, key: definition.key,
    plainKey: scan.plainKeys.get(id) ?? definition.key,
    noteKey: entry.noteKey, matchByOrder: matchesByOrder(entry),
    form: form === 'shortcut' && input[entry.end] === '(' ? 'collapsed' : form }
}

function resolvedMedia(scan: Scan, input: string): Media[] {
  const resolved: Media[] = []
  const identifiers = new Map<string, string>()
  for (const entry of scan.unresolved) {
    const media = resolveEntry(entry, scan, identifiers, input)
    if (media !== undefined) resolved.push(media)
  }
  return resolved
}

/**
 * A label or title spanning lines, without the container prefixes the input holds there and the initial whitespace
 * a paragraph strips from each line (CommonMark 4.8).
 */
function lineSource(source: string): string { return source.replace(/(\r\n?|\n)[ \t]+/gu, '$1') }

/** Each continuation line repeats the prefixes of the containers open around the block, outermost first. */
function trackPrefix(sourced: SourcedBlock, token: Token): void {
  if (token.start.offset < (sourced.cuts.at(-1)?.[1] ?? 0)) return
  if (LINE_ENDINGS.has(token.type)) sourced.pending = sourced.outer
  else if (sourced.pending > 0 && CONTAINER_PREFIXES.has(token.type)) {
    sourced.cuts.push([token.start.offset, token.end.offset])
    sourced.pending--
  } else sourced.pending = 0
}

function blockSource(scan: Scan, token: Token, input: string): string {
  const sourced = scan.sourced.pop()
  if (sourced === undefined || sourced.cuts.length === 0) return input.slice(token.start.offset, token.end.offset)
  let source = ''
  let at = sourced.start
  for (const [start, end] of sourced.cuts) { source += input.slice(at, start); at = end }
  return source + input.slice(at, token.end.offset)
}

function enterScanned(scan: Scan, token: Token, input: string): void {
  if (!SCAN_ON_ENTER.has(token.type)) return
  if (!SOURCE_ON_ENTER.has(token.type)) { enterToken(scan, token, ''); return }
  if (token.type !== 'autolink') {
    scan.sourced.push({ start: token.start.offset, outer: scan.containers, pending: 0, cuts: [] })
  }
  enterToken(scan, token, input.slice(token.start.offset, token.end.offset))
}

function scanEvent(scan: Scan, event: Event, input: string): void {
  const [action, token, context] = event
  if (CONTAINERS.has(token.type)) scan.containers += action === 'enter' ? 1 : -1
  if (action === 'enter') {
    for (const sourced of scan.sourced) trackPrefix(sourced, token)
    enterScanned(scan, token, input)
    return
  }
  if (token.type === 'definition') {
    exitToken(scan, token, blockSource(scan, token, input))
    return
  }
  if (!SCAN_ON_EXIT.has(token.type)) return
  exitToken(scan, token, SOURCE_ON_EXIT.has(token.type) ? lineSource(context.sliceSerialize(token)) : '')
}

/** The first parsed definition of each identifier wins, including unused definitions; `gfm` false reads CommonMark labels. */
export function gfmReferences(events: readonly Event[], input: string, enableMath: boolean, gfm = true): GfmReferences {
  const scan: Scan = { definitions: new Map(), plainKeys: new Map(), definitionSources: [], unresolved: [], autos: [], notes: [],
    definition: undefined, media: [], enableMath, gfm,
    openNotes: [], containers: 0, sourced: [] }
  for (const event of events) scanEvent(scan, event, input)
  return { media: [...resolvedMedia(scan, input), ...scan.autos].sort((a, b) => a.at - b.at),
    definitions: [...scan.definitions.values()].filter(definition => spellableDefinition(definition) && isUrlAllowed(definition.href)),
    definitionSources: scan.definitionSources, notes: scan.notes }
}

/** Take the references in table rows from the parse that matched their decoded labels; one with a pipe stays inline. */
export function withTableMedia(references: GfmReferences, cells: GfmReferences, rows: readonly [number, number][],
  originalOffset: (at: number) => number): GfmReferences {
  const authored = within(rows)
  const resolved = within(rows)
  // Code in a cell label still holds the backslash that the cell consumes.
  const media = cells.media.map(entry => ({ ...entry, at: originalOffset(entry.at), label: entry.label.replaceAll('\\|', '|') }))
    .filter(({ at }) => resolved(at))
    .map((entry): Media => {
      if (entry.key?.includes('|') !== true) return entry
      const { key: _, ...inline } = entry
      return inline
    })
  return { ...references, media: [...references.media.filter(({ at }) => !authored(at)), ...media].sort((a, b) => a.at - b.at) }
}

interface MediaQueue { entries: Media[], next: number }

function containsImage(nodes: readonly Inline[]): boolean {
  for (const node of nodes) {
    if (node.type === 'image') return true
    if ('children' in node && Array.isArray(node.children) && containsImage(node.children as Inline[])) return true
  }
  return false
}

function takeMedia(queue: MediaQueue | undefined): Media | undefined {
  return queue?.entries[queue.next++]
}

function matchingMedia(node: LinkNode | ImageNode, pending: Map<string, MediaQueue>, ordered: Map<string, MediaQueue>,
  noteKey: string): Media | undefined {
  const href = node.type === 'link' ? node.href : node.src
  if (href === undefined) return
  const label = node.type === 'link'
    ? node.children.length === 1 && node.children[0]?.type === 'text' ? node.children[0].value : nodeText(node.children)
    : node.alt ?? ''
  const source = mediaKey(node.type, href, label, noteKey)
  if (ordered.size === 0) return takeMedia(pending.get(source))
  const fallback = mediaKey(node.type, href, '', noteKey)
  if (node.type === 'link' && containsImage(node.children)) {
    return takeMedia(ordered.get(fallback)) ?? takeMedia(pending.get(source))
  }
  return takeMedia(pending.get(source)) ?? takeMedia(ordered.get(fallback))
}

/** C2-I-124: an autolink whose body Carve does not read as one stays a link. */
function spelledAsAutolink(media: Media): boolean {
  if (media.kind !== 'autolink' || media.keepLink === true || media.label.includes('](')) return false
  const body = `${media.label}>`
  return urlEnd(body, 0, body.length) === media.label.length || emailEnd(body, 0, body.length) === media.label.length
}

/**
 * carve-js#5894: the 0.2 writer spells formatted link content in Carve, which no longer folds to the GFM key, so such a
 * collapsed or shortcut reference is written in full, as 0.1.17 wrote it.
 */
function spelledForm(node: LinkNode | ImageNode, media: Media): NonNullable<LinkNode['refForm']> {
  const form = media.form ?? 'full'
  if (form === 'full') return form
  if (node.type === 'image') return keyedText(node.alt ?? '', media) ? form : 'full'
  if (node.children.length === 0) return form
  const text = node.children.length === 1 && node.children[0]!.type === 'text' ? node.children[0].value : undefined
  return text !== undefined && keyedText(text, media) ? form : 'full'
}

/** carve#7150: GFM matches a shortcut or collapsed label case-folded, Carve by its folded text (C2-I-079). */
function keyedText(text: string, media: Media): boolean {
  return media.plainKey === undefined || foldLabel(text) === media.plainKey
}

function restoreMedia(node: Node, pending: Map<string, MediaQueue>, ordered: Map<string, MediaQueue>, noteKey: string): void {
  if (node.type !== 'link' && node.type !== 'image') return
  const media = matchingMedia(node, pending, ordered, noteKey)
  if (media?.key !== undefined) {
    node.key = media.key
    node.namespace = 'link'
    node.refForm = spelledForm(node, media)
  }
  if (media?.emptyTitle === true && node.tooltip === undefined) node.tooltip = ''
  if (node.type === 'link' && media !== undefined && spelledAsAutolink(media)) {
    Object.assign(node, { type: 'autolink', href: media.href,
      ...(media.href.startsWith('mailto:') && media.label !== media.href ? { text: media.label } : {}) })
    Reflect.deleteProperty(node, 'children')
  }
}

/** C2-B-197: a shortcut alone in a paragraph is no block image. */
function shortcutParagraph(node: Node): void {
  if (node.type !== 'paragraph' || node.role !== 'image') return
  const image = node.children[0]
  if (image?.type === 'image' && image.refForm === 'shortcut') delete node.role
}

/** Text of these characters is written without an escape, as `PR #12` and `v1.0.0`, so it needs no read-back. */
const BARE_TEXT = /^(?:[\p{L}\p{N}_]|[ .-](?![ .-])|#\d+(?![\p{L}\p{N}_.-]))+$/u

function bareReference(node: LinkNode | ImageNode): boolean {
  const child = node.type === 'link' && node.children.length === 1 ? node.children[0] : undefined
  const text = node.type === 'image' ? node.alt : child?.type === 'text' ? child.value : undefined
  return text !== undefined && BARE_TEXT.test(text) && foldLabel(text) === node.key
}

/** C2-I-079: an escape in the written text, as in `What\'s new`, changes the key, so that reference is written in full. */
function spellReferences(references: readonly (LinkNode | ImageNode)[]): void {
  const tested = references.filter(node => node.refForm !== 'full' && !bareReference(node))
  if (tested.length === 0) return
  const keys = new Set(references.flatMap(node => node.key ?? []))
  for (const node of unspelledReferences(tested, keys)) node.refForm = 'full'
}

/** Attach source forms to the imported nodes before the 0.2 writer runs. */
export function restoreGfmReferences(children: DocumentNode['children'], references: GfmReferences): void {
  if (references.media.length === 0 && references.definitions.length === 0) return
  const pending = new Map<string, MediaQueue>()
  const ordered = new Map<string, MediaQueue>()
  for (const media of references.media) {
    const target = media.matchByOrder === true ? ordered : pending
    const key = mediaKey(media.kind, media.href, media.matchByOrder === true ? '' : media.label, media.noteKey)
    let queue = target.get(key)
    if (queue === undefined) { queue = { entries: [], next: 0 }; target.set(key, queue) }
    queue.entries.push(media)
  }
  const restored: (LinkNode | ImageNode)[] = []
  const visit = (node: Node, noteKey = ''): void => {
    const owner = node.type === 'footnote' ? node.key.toLowerCase() : noteKey
    restoreMedia(node, pending, ordered, owner)
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) restored.push(node)
    for (const child of childNodes(node)) visit(child, owner)
    shortcutParagraph(node)
  }
  for (const child of children) visit(child)
  spellReferences(restored)
  append(children, references.definitions)
}
