// GFM reference syntax is absent from micromark's HTML; carry it beside the compiled events.
import type { CompileContext, Event, HtmlExtension, Token } from 'micromark-util-types'
import { micromark } from 'micromark'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-math'
import { defaultTreeAdapter, parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { childNodes, type DocumentNode, type ImageNode, type Inline, type LinkNode, type LinkReferenceDefinitionNode,
  type Node } from '../../src/ast.ts'
import { foldLabel } from '../../src/ast-attributes.ts'

type MediaKind = 'link' | 'image' | 'autolink'
interface Media {
  kind: MediaKind
  at: number
  label: string
  href: string
  noteKey: string | undefined
  key?: string
  form?: 'full' | 'collapsed' | 'shortcut'
}
interface PendingMedia {
  kind: 'link' | 'image'
  at: number
  label: string
  rawLabel: string
  href?: string
  reference?: string
  form?: Media['form']
  inline: boolean
  noteKey: string | undefined
}
interface PendingDefinition { key: string, href: string, source: string, tooltip?: string }
interface Scan {
  definitions: Map<string, LinkReferenceDefinitionNode>
  definitionSources: string[]
  unresolved: PendingMedia[]
  autos: Media[]
  notes: GfmReferences['notes']
  definition: PendingDefinition | undefined
  media: PendingMedia[]
  note: GfmReferences['notes'][number] | undefined
  enableMath: boolean
}

const SOURCE_ON_ENTER = new Set(['definition', 'gfmFootnoteDefinition', 'autolink'])
const SOURCE_ON_EXIT = new Set(['definitionLabelString', 'definitionDestinationString', 'definitionTitleString',
  'gfmFootnoteDefinitionLabelString', 'labelText', 'referenceString', 'resourceDestinationString'])

export interface GfmReferences {
  media: Media[]
  definitions: LinkReferenceDefinitionNode[]
  definitionSources: string[]
  notes: { key: string, source: string }[]
}

function decoded(source: string): string {
  return source.replace(/\\([!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-])/gu, '$1')
}

function identifier(key: string): string { return foldLabel(decodedDestination(key)).toLowerCase() }

function normalizedUrl(href: string): string {
  try { return decodeURIComponent(href) } catch { return href }
}

function nodeText(nodes: readonly Inline[]): string {
  let text = ''
  for (const node of nodes) {
    if (node.type === 'image') text += node.alt ?? ''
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
      else result += htmlLabelText(node.childNodes)
    }
  }
  return result
}

function labelMathHtml(): HtmlExtension {
  return { enter: { mathText(this: CompileContext) { this.tag('<span>') } },
    exit: { mathText(this: CompileContext) { this.tag('</span>') },
      mathTextData(this: CompileContext, token: Token) { this.raw(this.encode(this.sliceSerialize(token))) } } }
}

const SEMANTIC_LABEL_TAG = /^(?:abbr|b|del|em|i|ins|mark|s|strike|strong|sub|sup|u)$/iu

function preserveRawLabelTags(source: string): string {
  return source.replace(/<\/?([a-z][a-z0-9-]*)(?:\s[^<>]*)?\s*>/giu, (tag, name: string) =>
    SEMANTIC_LABEL_TAG.test(name) ? tag : tag.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
}

/** Match the imported link by what its GFM label renders, including emphasis, entities, and image alt text. */
function renderedLabel(source: string, enableMath: boolean, definitions = ''): string {
  if (!/[*_`!&\\<~]/u.test(source) && (!enableMath || !source.includes('$'))) return decoded(source)
  const label = preserveRawLabelTags(source)
  const html = micromark(definitions === '' ? label : `${label}\n\n${definitions}`, {
    extensions: [gfm(), ...(enableMath ? [math()] : [])],
    htmlExtensions: enableMath ? [labelMathHtml()] : [], allowDangerousHtml: true })
  const nodes = parseFragment(html).childNodes
  const paragraph = nodes.find(node => defaultTreeAdapter.isElementNode(node) && node.tagName === 'p')
  return htmlLabelText(paragraph !== undefined && defaultTreeAdapter.isElementNode(paragraph) ? paragraph.childNodes : nodes)
}

function decodedDestination(source: string): string {
  const escaped = decoded(source).replaceAll('<', '&lt;')
  return htmlLabelText(parseFragment(`<span>${escaped}</span>`).childNodes)
}

function mediaKey(kind: MediaKind, href: string, label: string, noteKey = ''): string {
  return `${noteKey}\0${kind === 'autolink' ? 'link' : kind}\0${normalizedUrl(href)}\0${label}`
}

function enterToken(scan: Scan, token: Event[1], source: string): void {
  const media = scan.media.at(-1)
  if (token.type === 'definition') scan.definition = { key: '', href: '', source }
  else if (token.type === 'gfmFootnoteDefinition') scan.note = { key: '', source }
  else if (token.type === 'link' || token.type === 'image') {
    scan.media.push({ kind: token.type, at: token.start.offset, label: '', rawLabel: '', inline: false,
      noteKey: scan.note?.key.toLowerCase() })
  } else if (token.type === 'reference' && media !== undefined) media.form = 'collapsed'
  else if (token.type === 'resource' && media !== undefined) { media.inline = true; media.href = '' }
  else if (token.type === 'autolink') {
    const value = source.slice(1, -1)
    const href = value.includes('@') && !value.includes(':') ? `mailto:${value}` : value
    scan.autos.push({ kind: 'autolink', at: token.start.offset, label: value, href,
      noteKey: scan.note?.key.toLowerCase() })
  }
}

function exitDefinition(scan: Scan, type: string, source: string): void {
  const definition = scan.definition
  if (definition === undefined) return
  if (type === 'definitionLabelString') definition.key = source
  else if (type === 'definitionDestinationString') definition.href = decodedDestination(source)
  else if (type === 'definitionTitleString') definition.tooltip = decodedDestination(source)
  else if (type === 'definition') {
    const key = foldLabel(decodedDestination(definition.key))
    const id = key.toLowerCase()
    if (id !== '' && !scan.definitions.has(id)) {
      scan.definitions.set(id, { type: 'link_reference_definition', namespace: 'link', key, href: definition.href,
        ...(definition.tooltip !== undefined ? { tooltip: definition.tooltip } : {}) })
      scan.definitionSources.push(definition.source)
    }
    scan.definition = undefined
  }
}

function exitMedia(scan: Scan, type: string, source: string): void {
  const media = scan.media.at(-1)
  if (media === undefined) return
  if (type === 'labelText') { media.rawLabel = source; media.label = renderedLabel(source, scan.enableMath) }
  else if (type === 'resourceDestinationString') media.href = decodedDestination(source)
  else if (type === 'referenceString') { media.reference = source; media.form = 'full' }
  else if (type === media.kind) { scan.unresolved.push(media); scan.media.pop() }
}

function exitToken(scan: Scan, token: Event[1], source: string): void {
  exitDefinition(scan, token.type, source)
  if (scan.note !== undefined) {
    if (token.type === 'gfmFootnoteDefinitionLabelString') scan.note.key = decoded(source)
    else if (token.type === 'gfmFootnoteDefinition') {
      scan.notes.push(scan.note)
      scan.note = undefined
    }
  }
  exitMedia(scan, token.type, source)
}

function resolvedMedia(scan: Scan): Media[] {
  const resolved: Media[] = []
  const definitions = scan.definitionSources.join('\n')
  for (const entry of scan.unresolved) {
    const label = entry.rawLabel.includes('![') && definitions !== ''
      ? renderedLabel(entry.rawLabel, scan.enableMath, definitions) : entry.label
    if (entry.inline) {
      resolved.push({ kind: entry.kind, at: entry.at, label, href: entry.href ?? '',
        noteKey: entry.noteKey })
      continue
    }
    const key = entry.form === 'full' ? entry.reference ?? '' : entry.rawLabel
    const definition = scan.definitions.get(identifier(key))
    if (definition === undefined) continue
    const alertLabel = /^!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)$/u.test(label)
    resolved.push({ kind: entry.kind, at: entry.at, label, href: definition.href, key: definition.key,
      noteKey: entry.noteKey,
      form: entry.form ?? (alertLabel ? 'collapsed' : 'shortcut') })
  }
  return resolved
}

/** The first parsed definition of each GFM identifier wins, including unused definitions. */
export function gfmReferences(events: readonly Event[], input: string, enableMath: boolean): GfmReferences {
  const scan: Scan = { definitions: new Map(), definitionSources: [], unresolved: [], autos: [], notes: [],
    definition: undefined, media: [], enableMath,
    note: undefined }
  for (const [action, token] of events) {
    const needsSource = action === 'enter' ? SOURCE_ON_ENTER.has(token.type) : SOURCE_ON_EXIT.has(token.type)
    const source = needsSource ? input.slice(token.start.offset, token.end.offset) : ''
    if (action === 'enter') enterToken(scan, token, source)
    else exitToken(scan, token, source)
  }
  return { media: [...resolvedMedia(scan), ...scan.autos].sort((a, b) => a.at - b.at),
    definitions: [...scan.definitions.values()], definitionSources: scan.definitionSources, notes: scan.notes }
}

function matchingMedia(node: LinkNode | ImageNode, pending: Map<string, Media[]>, noteKey: string): Media | undefined {
  const href = node.type === 'link' ? node.href : node.src
  if (href === undefined) return
  const label = node.type === 'link' ? nodeText(node.children) : node.alt ?? ''
  return pending.get(mediaKey(node.type, href, label, noteKey))?.shift()
}

function restoreMedia(node: Node, pending: Map<string, Media[]>, noteKey: string): void {
  if (node.type !== 'link' && node.type !== 'image') return
  const media = matchingMedia(node, pending, noteKey)
  if (media?.key !== undefined) {
    node.key = media.key
    node.namespace = 'link'
    node.refForm = media.form ?? 'full'
  }
  if (media?.kind === 'autolink' && node.type === 'link') {
    Object.assign(node, { type: 'autolink', href: media.href,
      ...(media.href.startsWith('mailto:') ? { text: media.label } : {}) })
    Reflect.deleteProperty(node, 'children')
  }
}

/** Attach source forms to the imported nodes before the 0.2 writer runs. */
export function restoreGfmReferences(children: DocumentNode['children'], references: GfmReferences): void {
  if (references.media.length === 0 && references.definitions.length === 0) return
  const pending = new Map<string, Media[]>()
  for (const media of references.media) {
    const key = mediaKey(media.kind, media.href, media.label, media.noteKey)
    const entries = pending.get(key) ?? []
    entries.push(media)
    pending.set(key, entries)
  }
  const visit = (node: Node, noteKey = ''): void => {
    const owner = node.type === 'footnote' ? node.key.toLowerCase() : noteKey
    restoreMedia(node, pending, owner)
    for (const child of childNodes(node)) visit(child, owner)
  }
  for (const child of children) visit(child)
  children.push(...references.definitions)
}
