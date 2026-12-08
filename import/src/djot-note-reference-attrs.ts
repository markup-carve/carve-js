// Authored attributes on Djot note calls that djot.js renders beside generated role and href attributes.
import type { AstNode, Attributes, Doc } from '@markup-carve/djot-importer'
import { forEachSlot, SOURCE_ORDER, type DocumentNode, type Node } from '../../src/ast.ts'

interface AuthoredAttrs { at: number, attributes: Attributes }
type FootnoteRef = Extract<Node, { type: 'footnote_ref' }>

export class DjotNoteReferenceAttrs {
  private readonly byKey = new Map<string, AuthoredAttrs[]>()

  constructor(doc: Doc) {
    for (const node of doc.children) this.capture(node)
    for (const note of Object.values(doc.footnotes)) this.capture(note)
    for (const entries of this.byKey.values()) entries.sort((a, b) => a.at - b.at)
  }

  private capture(node: AstNode): void {
    if (node.tag === 'footnote_reference') {
      const entries = this.byKey.get(node.text) ?? []
      entries.push({ at: node.pos?.start.offset ?? Number.MAX_SAFE_INTEGER, attributes: node.attributes ?? {} })
      this.byKey.set(node.text, entries)
    }
    // Image alt note calls become text, so they have no footnote_ref node to receive attributes.
    if (node.tag === 'image') return
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) this.capture(child)
    }
  }

  apply(children: DocumentNode['children']): void {
    for (const node of children) this.restore(node)
  }

  private restore(node: Node): void {
    if (node.type === 'footnote_ref') this.restoreNote(node)
    forEachSlot(node, children => { for (const child of children) this.restore(child) }, SOURCE_ORDER)
  }

  private restoreNote(node: FootnoteRef): void {
    const authored = this.byKey.get(node.key)?.shift()?.attributes
    if (authored === undefined) return
    const pairs = this.orderedKeyValues(node, authored)
    if (pairs.length === 0 && authored['id'] === undefined) return
    node.attrs = { ...node.attrs, ...(node.attrs?.id !== undefined || authored['id'] === undefined ? {} : { id: authored['id'] }),
      ...(pairs.length === 0 ? {} : { keyValues: pairs }) }
  }

  private orderedKeyValues(node: FootnoteRef, authored: Attributes): [string, string][] {
    const existing = new Map(node.attrs?.keyValues ?? [])
    const pairs: [string, string][] = []
    for (const [key, value] of Object.entries(authored)) {
      if (key === 'id' || key === 'class') continue
      if (key === 'role' || key === 'href' || key === 'data-footnote-ref') pairs.push([key, value])
      else if (existing.has(key)) pairs.push([key, existing.get(key) ?? value])
    }
    for (const [key, value] of existing) if (!Object.hasOwn(authored, key)) pairs.push([key, value])
    return pairs
  }
}
