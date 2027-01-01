// The footnote section of a render (C2-H-089 to C2-H-093).
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { foldLabel } from '../../src/index.ts'
import {
  attr, classList, content, elements, has, ignoredCarrier, isBlank, isElement, isRawSpan, isText, type HtmlContext, type NoteEntry,
} from './html-dom.ts'
import { treatment } from './html-elements.ts'
import { append } from '../../src/append.ts'

/**
 * Elements of a bridged format, by whether its renderer wrote them as note markup. The footnote roles, classes and data
 * attributes of any other element are the author's (carve#7549, carve#7561).
 */
const generated = new WeakMap<Html.Element, boolean>()

export function settleNoteMarkup(node: Html.Element, note: boolean): void { generated.set(node, note) }

export function isAuthoredMarkup(node: Html.Element): boolean { return generated.get(node) === false }

export function hasFootnoteMarker(node: Html.Element): boolean {
  if (isAuthoredMarkup(node)) return false
  return attr(node, 'role') === 'doc-endnotes' || attr(node, 'class')?.split(' ').includes('footnotes') === true
}

/** C2-M-062: a note reference, as a render and as GitHub write it. */
export function isNoteRef(node: Html.ChildNode): node is Html.Element {
  if (!isElement(node) || node.tagName !== 'a' || isAuthoredMarkup(node)) return false
  return attr(node, 'role') === 'doc-noteref' || has(node, 'data-footnote-ref')
}

/**
 * djot.js opens a note reference with its generated id, where a link opens with its destination, and the note section
 * with a rule, where every other section opens with its heading.
 */
function isDjotNoteMarkup(node: Html.Element): boolean {
  if (node.tagName === 'section') return elements(node)[0]?.tagName === 'hr'
  const [id, href, role] = node.attrs
  return node.tagName === 'a' && id?.name === 'id' && href?.name === 'href' && role?.value === 'doc-noteref'
}

export function settleDjotNotes(nodes: Html.ChildNode[]): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !isElement(node)) continue
    settleNoteMarkup(node, isDjotNoteMarkup(node))
    append(pending, content(node))
  }
}

export function isFootnoteSection(node: Html.Element): boolean {
  return hasFootnoteMarker(node) && elements(node).some(child => child.tagName === 'ol')
}

/** C2-M-063: the backlink of a note, as a render and as GitHub write it. */
export function isBacklink(node: Html.ChildNode): boolean {
  // The bridges settle no generated backlink.
  if (!isElement(node) || node.tagName !== 'a' || generated.has(node)) return false
  return attr(node, 'role') === 'doc-backlink' || has(node, 'data-footnote-backref') || classList(node).includes('footnote-backref')
}

function withoutTrailingSpaces(node: Html.ChildNode | undefined): void {
  if (node === undefined || !isText(node)) return
  let end = node.value.length
  while (end > 0 && (node.value[end - 1] === ' ' || node.value[end - 1] === '\t')) end--
  node.value = node.value.slice(0, end)
}

/** C2-M-063: takes the spaces before each backlink in the note `item`. A nested section has notes of its own. */
function trimBeforeBacklinks(item: Html.Element): void {
  const pending = [item]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const nodes = content(node)
    let isBefore = false
    for (let at = nodes.length - 1; at >= 0; at--) {
      const child = nodes[at]!
      if (isBefore) withoutTrailingSpaces(child)
      // Spaces between two backlinks do not hide the text before the first.
      isBefore = isBacklink(child) || (isBefore && isText(child) && child.value === '')
      if (isElement(child) && !isLiteral(child) && !isFootnoteSection(child)) pending.push(child)
    }
  }
}

function isLiteral(node: Html.Element): boolean {
  return node.tagName === 'pre' || node.tagName === 'code' || isRawSpan(node) || treatment(node) === 'raw'
}

/** C2-H-091: the backlinks a render adds to the last paragraph of a note, or as a paragraph of their own. */
function dropBacklinks(item: Html.Element): void {
  const last = elements(item).at(-1)
  if (last?.tagName !== 'p') return
  const nodes = last.childNodes
  let end = nodes.length
  while (end > 0) {
    const node = nodes[end - 1]
    if (node === undefined || !(isBacklink(node) || (isText(node) && node.value.trim() === ''))) break
    end--
  }
  if (end === nodes.length || !nodes.slice(end).some(isBacklink)) return
  if (end > 0 && !nodes.slice(0, end).every(node => isText(node) && node.value.trim() === '')) {
    last.childNodes = nodes.slice(0, end)
    withoutTrailingSpaces(last.childNodes.at(-1))
    return
  }
  item.childNodes = item.childNodes.filter(node => node !== last)
}

/** C2-H-186: why a note's `data-carve-inline-footnote` is not read, or undefined when it is. */
function inlineFault(item: Html.Element, referenced: boolean): string | undefined {
  if (has(item, 'data-carve-footnote-label')) return 'the note also carries a footnote key'
  if (!referenced) return 'no reference points to the note'
  const blocks = content(item).filter(node => !isBlank(node))
  const single = blocks.length <= 1 && blocks.every(node => isElement(node) && node.tagName === 'p')
  return single ? undefined : 'the note holds more than one paragraph'
}

function noteEntry(item: Html.Element, references: Set<string | undefined> | undefined, context: HtmlContext): NoteEntry {
  const referenced = references !== undefined
  const label = attr(item, 'data-carve-footnote-label')
  const inline = has(item, 'data-carve-inline-footnote')
  const fault = inline ? inlineFault(item, referenced) : undefined
  if (fault !== undefined) ignoredCarrier(context, item, 'data-carve-inline-footnote', fault)
  if (label !== undefined && (label === '' || foldLabel(label) !== label || inline)) {
    ignoredCarrier(context, item, 'data-carve-footnote-label', inline ? 'the note is also an inline footnote' : 'the key is not folded')
    return { item, inline: false }
  }
  // C2-H-186: a reference that carries another key makes the carriers of both disagree, and neither is read.
  if (label !== undefined && [...references ?? []].some(key => key !== undefined && key !== label)) {
    ignoredCarrier(context, item, 'data-carve-footnote-label', 'a reference to the note carries another key')
    return { item, inline: false }
  }
  return { item, ...(label !== undefined ? { label } : {}), inline: inline && fault === undefined }
}

function withoutFragment(url: URL): string {
  url.hash = ''
  return url.href.replace(/#$/u, '')
}

/** The end of `url` without the spaces and controls that a URL parser drops there. */
function urlEnd(url: string): number {
  let end = url.length
  while (end > 0 && url.charCodeAt(end - 1) <= 0x20) end--
  return end
}

function parsedUrl(url: string, base?: string): URL | undefined {
  try { return new URL(url, base) } catch { return undefined }
}

/** The first `<base>` with an `href` counts, and a relative one leaves the address of the page unknown. */
function documentBase(nodes: Html.ChildNode[]): string | undefined {
  const top = nodes.filter(isElement).flatMap(node => node.tagName === 'html' ? elements(node) : [node])
  const all = top.flatMap(node => node.tagName === 'head' ? elements(node) : [node])
  const named = all.find(node => node.tagName === 'base' && has(node, 'href'))
  const url = named === undefined ? undefined : parsedUrl(attr(named, 'href') ?? '')
  return url === undefined ? undefined : withoutFragment(url)
}

/** C2-M-062: the `href` of a note reference, as `#` and its fragment where it leads to the page that `<base>` names. */
export function noteHref(node: Html.Element, context: HtmlContext): string | undefined {
  const href = attr(node, 'href')
  const hash = href?.indexOf('#') ?? -1
  if (href === undefined || hash <= 0 || context.baseUrl === undefined) return href
  const url = parsedUrl(href, context.baseUrl)
  return url !== undefined && withoutFragment(url) === context.baseUrl ? href.slice(hash, urlEnd(href)) : href
}

/** Records the notes of every footnote section before the references to them are read. */
export function collectNotes(nodes: Html.ChildNode[], context: HtmlContext): void {
  const base = documentBase(nodes)
  if (base !== undefined) context.baseUrl = base
  const pending = [...nodes]
  const sections: Html.Element[] = []
  const referenced = new Map<string, Set<string | undefined>>()
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !isElement(node) || isRawSpan(node)) continue
    if (node.tagName === 'section' && isFootnoteSection(node)) sections.push(node)
    else recordReference(node, referenced, context)
    // A note can hold the reference to another note.
    append(pending, content(node))
  }
  for (const section of sections) collectSection(section, referenced, context)
}

function recordReference(node: Html.Element, referenced: Map<string, Set<string | undefined>>, context: HtmlContext): void {
  if (node.tagName !== 'a' || attr(node, 'role') !== 'doc-noteref' || isAuthoredMarkup(node)) return
  const href = noteHref(node, context)
  if (href?.startsWith('#') !== true) return
  const keys = referenced.get(href.slice(1)) ?? new Set<string | undefined>()
  keys.add(attr(node, 'data-carve-footnote-label'))
  referenced.set(href.slice(1), keys)
}

function collectSection(node: Html.Element, referenced: Map<string, Set<string | undefined>>, context: HtmlContext): void {
  const list = elements(node).find(child => child.tagName === 'ol')
  for (const item of list === undefined ? [] : elements(list).filter(child => child.tagName === 'li')) {
    const id = attr(item, 'id')
    dropBacklinks(item)
    trimBeforeBacklinks(item)
    if (id !== undefined && id !== '') context.notes.set(id, noteEntry(item, referenced.get(id), context))
  }
}
