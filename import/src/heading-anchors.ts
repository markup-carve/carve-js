// The Carve id of each heading by the anchor GitHub gives it (carve#8811), for the fragments of an imported GFM document.
import type { ResolvedTree } from '../../src/index.ts'
import { childNodes, type HeadingNode, type Inline, type Node } from '../../src/ast.ts'
import { plainText } from '../../src/ast-text.ts'
import { gfmAnchor, GfmAnchorNumbers } from '../../src/gfm-anchors.ts'
import { decodeReferences } from './character-references.ts'

/** A heading in the order GitHub numbers them; one in raw HTML has no Carve id and still takes its number. */
interface Numbered { text: string, id: string | undefined }

/** The index behind the tag that starts at `start`, or -1 where it never ends. */
function tagEnd(html: string, start: number): number {
  let quote = ''
  for (let at = start; at < html.length; at++) {
    const char = html[at]!
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '>') return at + 1
    else if (char === '"' || char === "'") quote = char
  }
  return -1
}

/** The index behind the comment or tag at the `<` at `start`, or behind a `<` that is text; -1 where the markup never ends. */
function markupEnd(html: string, start: number): number {
  if (html.startsWith('<!--', start)) {
    const end = html.indexOf('-->', start + 4)
    return end < 0 ? -1 : end + 3
  }
  return /[A-Za-z/]/u.test(html[start + 1] ?? '') ? tagEnd(html, start) : start + 1
}

/** What a heading holds besides text on GitHub: an image, a comment, a line end and a note reference add nothing to its anchor. */
const SILENT: ReadonlySet<string> = new Set(['image', 'comment', 'soft_break', 'hard_break', 'footnote_ref', 'inline_footnote'])

function ownText(node: Node): string {
  if (node.type === 'symbol') return node.name
  if (node.type === 'abbreviation' || node.type === 'autolink' || node.type === 'mention' || node.type === 'tag' ||
    node.type === 'non_breaking_space' || node.type === 'smart_punctuation') return plainText([node])
  return 'value' in node && typeof node.value === 'string' ? node.value : ''
}

/** Reads the headings of the body or of one note. The tags of a raw HTML heading may lie in several nodes. */
class HeadingReader {
  readonly found: Numbered[] = []
  /** The headings of each note that holds one. */
  readonly notes = new Map<Node | null, Numbered[]>()
  private open: Numbered | undefined
  /** Whether a note was read that refers to another: the tree no longer says where GitHub counts that one. */
  private chained = false
  private readonly inNote: boolean

  constructor(inNote = false) {
    this.inNote = inNote
  }

  read(nodes: readonly Node[]): void {
    for (const node of nodes) this.node(node)
  }

  /** The headings behind those of the body, which are known only where no note refers to another. */
  noted(order: readonly (Node | null)[]): Numbered[] {
    return this.chained ? [] : order.flatMap(note => this.notes.get(note) ?? [])
  }

  private node(node: Node): void {
    if (node.type === 'heading') this.heading(node)
    else if (node.type === 'raw_block' || node.type === 'raw_inline') {
      if (node.format === 'html') this.html(node.value)
    } else if (node.type === 'footnote') this.note(node)
    else if (SILENT.has(node.type)) this.chained ||= this.inNote && node.type === 'footnote_ref'
    else if (childNodes(node).length > 0) this.read(childNodes(node))
    else if (this.open !== undefined) this.open.text += ownText(node)
  }

  private heading(node: HeadingNode): void {
    this.start(node.attrs?.id ?? node.generatedId)
    this.read(node.children)
    this.open = undefined
  }

  private start(id: string | undefined): void {
    this.open = { text: '', id }
    this.found.push(this.open)
  }

  private note(node: Node & { children: readonly Node[] }): void {
    const reader = new HeadingReader(true)
    reader.read(node.children)
    this.chained ||= reader.chained
    if (reader.found.length > 0) this.notes.set(node, reader.found)
    for (const [inner, headings] of reader.notes) this.notes.set(inner, headings)
  }

  /** A scan without a tree, so neither the depth of the HTML nor a heading split over nodes matters. */
  private html(html: string): void {
    if (this.open === undefined && !/<h[1-6]/iu.test(html)) return
    let at = 0
    for (let tag = html.indexOf('<'); tag >= 0; tag = html.indexOf('<', at)) {
      this.text(html.slice(at, tag))
      at = markupEnd(html, tag)
      if (at < 0) return
      this.tag(html.slice(tag, tag + 5))
    }
    this.text(html.slice(at))
  }

  private text(html: string): void {
    if (this.open !== undefined) this.open.text += decodeReferences(html)
  }

  private tag(head: string): void {
    const match = /^<(\/?)h[1-6][\t\n\f\r />]/iu.exec(head)
    if (match === null) return
    this.open = undefined
    if (match[1] === '') this.start(undefined)
  }
}

/** The anchors of a resolved document. GitHub writes the notes behind the body, in the order of their first use. */
export function headingAnchors(resolved: ResolvedTree): Map<string, string> {
  const reader = new HeadingReader()
  reader.read(resolved.document.children)
  return anchorIds([...reader.found, ...reader.noted(resolved.resolution.notes.map(note => note.definition))])
}

function anchorIds(headings: readonly Numbered[]): Map<string, string> {
  const anchors = new Map<string, string>()
  const numbers = new GfmAnchorNumbers()
  for (const { text, id } of headings) {
    const anchor = numbers.next(gfmAnchor(text))
    if (anchor && id) anchors.set(anchor, id)
  }
  // The exact spelling of an anchor wins over one that only composes to it.
  for (const [anchor, id] of [...anchors]) {
    const composed = anchor.normalize('NFC')
    if (!anchors.has(composed)) anchors.set(composed, id)
  }
  return anchors
}

/** The one anchor of a document with a single plain heading. */
export function singleHeadingAnchor(children: Inline[], id: string): Map<string, string> {
  const reader = new HeadingReader()
  reader.read([{ type: 'heading', level: 1, children, generatedId: id }])
  return anchorIds(reader.found)
}

/** What a fragment can name in one document. */
export interface FragmentTargets {
  /** The ids of the rendered page, which can lack that of a heading: one inside a raw `<template>`. */
  ids: ReadonlySet<string>
  /** The ids that the author wrote in HTML, those of a part that is not rendered included. */
  authored: ReadonlySet<string>
  /** The one id by its lower case, or null where several ids differ in case only: those stay as written (carve#3323). */
  aliases: ReadonlyMap<string, string | null>
  anchors: ReadonlyMap<string, string>
}

export interface FragmentMatch { id: string, reason: string }

/** The heading a decoded fragment has to be respelled for. Its GitHub anchor wins over an equal Carve id (carve#8832). */
export function fragmentHeading(fragment: string, { ids, authored, aliases, anchors }: FragmentTargets): FragmentMatch | undefined {
  const anchored = anchors.get(fragment) ?? anchors.get(fragment.normalize('NFC'))
  if (ids.has(fragment) && (anchored === undefined || authored.has(fragment))) return undefined
  const alias = aliases.get(fragment.toLowerCase())
  const id = anchored ?? alias ?? undefined
  if (id === undefined || id === fragment || !ids.has(id)) return undefined
  const caseOnly = id === alias
  return { id, reason: caseOnly ? 'the one heading id it matches without regard to case' : 'the id of the heading with that GitHub anchor' }
}
