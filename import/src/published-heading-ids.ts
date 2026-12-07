// carve#7116: restores the 0.1 `preserveHeadingIds` route of the Markdown importer. A published page keeps its
// anchors when its source is imported: the caller gives one id per heading in document order, and each id that the
// renderer would not generate anyway becomes the heading's authored id (C2-H-022, C2-H-024).
import { childNodes, type DocumentNode, type Node } from '../../src/ast.ts'
import { type HeadingNode } from '../../src/ast-nodes.ts'
import { resolvePublishedIds } from '../../src/resolve.ts'
import { ImportInputError, type Format } from './kit.ts'

function headingsOf(document: DocumentNode): HeadingNode[] {
  const headings: HeadingNode[] = []
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'heading') headings.push(node)
    const children = childNodes(node)
    for (let index = children.length - 1; index >= 0; index--) pending.push(children[index]!)
  }
  return headings
}

/** Gives each imported heading its published id; refuses a list whose length is not the number of headings. */
export function applyPublishedHeadingIds(children: DocumentNode['children'], ids: readonly string[], format: Format): void {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const headings = headingsOf(document)
  if (headings.length !== ids.length) {
    throw new ImportInputError(`preserveHeadingIds gives ${ids.length} ids for ${headings.length} headings`, format)
  }
  const resolved = structuredClone(document)
  const copies = headingsOf(resolved)
  const published = new Map(copies.map((copy, index) => [copy, ids[index]!]))
  // A heading that keeps another authored id gives it up first, as the 0.1 route did.
  copies.forEach((copy, index) => {
    if (copy.attrs?.id !== undefined && copy.attrs.id !== ids[index]) copy.attrs = { ...copy.attrs, id: ids[index]! }
  })
  resolvePublishedIds(resolved, published)
  headings.forEach((heading, index) => {
    const id = ids[index]!
    const copy = copies[index]!
    // A heading the resolve does not number, such as one in an unused note, takes its published id as written.
    if (copy.attrs?.id === undefined && copy.generatedId === id) return
    if (heading.attrs?.id !== id) heading.attrs = { ...heading.attrs, id }
  })
}
