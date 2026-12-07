// Authored attributes on Djot note calls that djot.js renders beside generated role and href attributes.
import type { AstNode, Attributes, Doc } from '@markup-carve/djot-importer'
import { childNodes, type DocumentNode, type Node } from '../../src/ast.ts'

export class DjotNoteReferenceAttrs {
  private readonly byKey = new Map<string, Attributes[]>()

  constructor(doc: Doc) {
    for (const node of doc.children) this.capture(node)
    for (const note of Object.values(doc.footnotes)) this.capture(note)
  }

  private capture(node: AstNode): void {
    if (node.tag === 'footnote_reference') {
      const entries = this.byKey.get(node.text) ?? []
      entries.push(node.attributes ?? {})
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
    if (node.type === 'footnote_ref') {
      const authored = this.byKey.get(node.key)?.shift()
      if (authored !== undefined) {
        const keys = ['role', 'href', 'data-footnote-ref'] as const
        const pairs: [string, string][] = keys.flatMap(key => authored[key] === undefined ? [] : [[key, authored[key]!]])
        if (pairs.length > 0 || authored['id'] !== undefined) {
          node.attrs = { ...node.attrs, ...(node.attrs?.id !== undefined || authored['id'] === undefined ? {} : { id: authored['id'] }),
            ...(pairs.length === 0 ? {} : { keyValues: [...node.attrs?.keyValues ?? [], ...pairs] }) }
        }
      }
    }
    for (const child of childNodes(node)) this.restore(child)
  }
}
