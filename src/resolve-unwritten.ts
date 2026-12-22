// What resolution reads of content that is not written: unused footnote definitions and snippet definitions.
import { childNodes, type FootnoteNode, forEachSlot, type Node } from './ast.ts'
import { attributesAct } from './include.ts'
import type { Reference, Scope, Walk } from './resolve.ts'
import { alignColumns } from './resolve-columns.ts'
import { type Viewed, viewedSlots } from './resolve-views.ts'

export function visitReference(node: Reference, walk: Walk): void {
  if (node.key === undefined) return
  walk.references.push(node)
  if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
}

/** The scope that a node of an unwritten note is read in, and the scope of the nodes below it. */
export type NodeScopes = (walk: Walk, node: Node, outer: Scope) => { own: Scope, below: Scope }

function readUnwritten(walk: Walk, { node, active }: Viewed, scope: Scope): void {
  walk.scope = scope
  if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
  if (node.type === 'xref') walk.xrefs.push(node)
  if (node.type === 'table') alignColumns(node, walk)
  if (active && node.attrs?.id !== undefined && attributesAct(node)) walk.identified.push(node)
}

/**
 * C2-A-109: a reference in a footnote definition that no reference uses, or that a duplicate lost to (C2-B-085), still
 * resolves, although the note is not written. Only its references and authored ids are read: it takes no number and no id.
 */
function resolveUnwrittenFootnote(walk: Walk, footnote: FootnoteNode, outer: Scope, nodeScopes: NodeScopes): void {
  const pending: { viewed: Viewed, scope: Scope }[] = []
  const enter = (viewed: Viewed, scope: Scope): void => {
    for (const below of viewedSlots(walk, viewed)) pending.push({ viewed: below, scope })
  }
  enter({ node: footnote, rendered: false, active: true }, walk.scopes.get(footnote) ?? outer)
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { own, below } = nodeScopes(walk, next.viewed.node, next.scope)
    readUnwritten(walk, next.viewed, own)
    enter(next.viewed, below)
  }
}

/** C2-N-090: a snippet definition renders nothing; its references resolve, and its notes take no number. */
export function visitSnippetDefinition(walk: Walk, definition: Node): void {
  const pending: Node[] = [...childNodes(definition)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
    forEachSlot(node, (nodes) => { for (const below of nodes) pending.push(below) })
  }
}

function visitFile(walk: Walk, children: readonly Node[], scope: Scope, files: Set<Node>, nodeScopes: NodeScopes): void {
  children.forEach((child) => {
    if (child.type === 'include') {
      files.add(child)
      visitFile(walk, child.children ?? [], walk.scopes.get(child) ?? scope, files, nodeScopes)
    }
    if (child.type === 'footnote' && !walk.resolution.noteOf.has(child)) resolveUnwrittenFootnote(walk, child, scope, nodeScopes)
  })
}

export function visitUnwritten(walk: Walk, children: readonly Node[], scope: Scope, nodeScopes: NodeScopes): void {
  const files = new Set<Node>()
  visitFile(walk, children, scope, files, nodeScopes)
  // The scopes name every include that the walk reached, also one inside a container.
  for (const [node, file] of walk.scopes) {
    if (node.type === 'include' && !files.has(node)) visitFile(walk, node.children ?? [], file, files, nodeScopes)
  }
}
