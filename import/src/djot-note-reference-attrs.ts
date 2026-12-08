// Authored attributes on Djot note calls that djot.js renders beside generated role and href attributes.
import type { AstNode, Attributes, Doc } from '@markup-carve/djot-importer'
import { forEachSlot, SOURCE_ORDER, type Attrs, type DocumentNode, type Node } from '../../src/ast.ts'

type FootnoteRef = Extract<Node, { type: 'footnote_ref' }>

// The render writes these itself; other authored keys reach the HTML importer unchanged and need no restore.
const RENDER_OWNED = new Set(['id', 'role', 'href', 'data-footnote-ref'])

export class DjotNoteReferenceAttrs {
  private readonly callAt: string
  private readonly byOffset = new Map<number, Attributes>()
  // Later passes drop `pos` before the render, so the offset is kept per node.
  private readonly offsets = new WeakMap<object, number>()

  /**
   * carve#7827: the render tags each call with its source offset under `callAt`, a name absent from the input, so a
   * call moved by a later pass keeps its own attributes.
   */
  constructor(doc: Doc, callAt: string) {
    this.callAt = callAt
    for (const node of doc.children) this.capture(node)
    for (const note of Object.values(doc.footnotes)) this.capture(note)
  }

  private capture(node: AstNode): void {
    const at = node.pos?.start.offset
    if (node.tag === 'footnote_reference' && at !== undefined && node.attributes !== undefined && rendersOver(node.attributes)) {
      this.byOffset.set(at, node.attributes)
      this.offsets.set(node, at)
    }
    // Image alt note calls become text, so they have no footnote_ref node to receive attributes.
    if (node.tag === 'image') return
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) this.capture(child)
    }
  }

  /** The marker attribute the render appends to a note call. */
  marker(node: object): string {
    const at = this.offsets.get(node)
    return at === undefined ? '' : ` ${this.callAt}="${at}"`
  }

  apply(children: DocumentNode['children']): void {
    for (const node of children) this.restore(node)
  }

  private restore(node: Node): void {
    if (node.type === 'footnote_ref') this.restoreNote(node)
    else if ((node.type === 'link' || node.type === 'inline_footnote') && node.attrs?.keyValues?.some(([key]) => key === this.callAt)) {
      node.attrs = attrsOf(node.attrs.id, node.attrs.classes, this.withoutMarker(node.attrs.keyValues))
    }
    forEachSlot(node, children => { for (const child of children) this.restore(child) }, SOURCE_ORDER)
  }

  // A fresh object rather than `delete`, which leaves tree nodes slow for the writer.
  private restoreNote(node: FootnoteRef): void {
    const at = node.attrs?.keyValues?.find(([key]) => key === this.callAt)?.[1]
    const authored = at === undefined ? undefined : this.byOffset.get(Number(at))
    if (node.attrs === undefined || authored === undefined) return
    const pairs = orderedKeyValues(this.withoutMarker(node.attrs.keyValues), authored)
    node.attrs = attrsOf(node.attrs.id ?? authored['id'], node.attrs.classes, pairs)
  }

  private withoutMarker(keyValues: [string, string][] | undefined): [string, string][] {
    return (keyValues ?? []).filter(([key]) => key !== this.callAt)
  }
}

function rendersOver(attributes: Attributes): boolean {
  for (const key in attributes) if (RENDER_OWNED.has(key)) return true
  return false
}

function attrsOf(id: string | undefined, classes: string[] | undefined, keyValues: [string, string][]): Attrs {
  return { ...(id === undefined ? {} : { id }), ...(classes === undefined ? {} : { classes }),
    ...(keyValues.length === 0 ? {} : { keyValues }) }
}

function orderedKeyValues(existing: [string, string][], authored: Attributes): [string, string][] {
  const present = new Map(existing)
  const pairs: [string, string][] = []
  for (const [key, value] of Object.entries(authored)) {
    if (key === 'id' || key === 'class') continue
    if (RENDER_OWNED.has(key)) pairs.push([key, value])
    else if (present.has(key)) pairs.push([key, present.get(key) ?? value])
  }
  for (const [key, value] of present) if (!Object.hasOwn(authored, key)) pairs.push([key, value])
  return pairs
}
