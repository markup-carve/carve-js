// What resolution reads of content that is not written: unused footnote definitions and snippet definitions.
import { childNodes, type FootnoteNode, forEachSlot, type Node } from './ast.ts'
import { attributesAct } from './include.ts'
import type { Reference, Scope, Walk } from './resolve.ts'
import { alignColumns } from './resolve-columns.ts'
import { type Viewed, viewedSlots } from './resolve-views.ts'

/** The scope in which `node` and what stands below it is read, where `around` is that of its parent. */
type ScopeAt = (walk: Walk, node: Node, around: Scope) => Scope

export function visitReference(node: Reference, walk: Walk): void {
  if (node.key === undefined) return
  walk.references.push(node)
  if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
}

function readUnwritten(walk: Walk, { node, active }: Viewed): void {
  if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
  if (node.type === 'xref') walk.xrefs.push(node)
  if (node.type === 'table') alignColumns(node, walk)
  if (active && node.attrs?.id !== undefined && attributesAct(node)) walk.identified.push(node)
}

/**
 * C2-A-109: a reference in a footnote definition that no reference uses, or that a duplicate lost to (C2-B-085), still
 * resolves, although the note is not written. Only its references and authored ids are read: it takes no number and no id.
 */
function resolveUnwrittenFootnote(walk: Walk, footnote: FootnoteNode, scope: Scope, scopeAt: ScopeAt): void {
  const known = walk.identified.length
  let whole = true
  const pending: [Viewed, Scope][] = []
  const push = (viewed: Viewed, around: Scope): void => { for (const below of viewedSlots(walk, viewed)) pending.push([below, around]) }
  push({ node: footnote, rendered: false, active: true }, walk.scopes.get(footnote) ?? scope)
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [next, around] = entry
    walk.scope = scopeAt(walk, next.node, around)
    readUnwritten(walk, next)
    // A snippet copy can refer to a note in here, whose body was then read with the written notes.
    if (next.node.type === 'footnote' && walk.resolution.noteOf.has(next.node)) {
      whole = false
      continue
    }
    push(next, walk.scope)
  }
  if (whole) walk.unwrittenIds.set(footnote, walk.identified.slice(known))
}

/** C2-N-090: a snippet definition renders nothing; its references resolve, and its notes take no number. */
export function visitSnippetDefinition(walk: Walk, definition: Node): void {
  const pending: Node[] = [...childNodes(definition)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
    forEachSlot(node, (nodes) => { for (const below of nodes) pending.push(below) })
  }
}

export function visitUnwritten(walk: Walk, children: readonly Node[], scope: Scope, scopeAt: ScopeAt): void {
  children.forEach((child) => {
    if (child.type === 'include') visitUnwritten(walk, child.children ?? [], walk.scopes.get(child) ?? scope, scopeAt)
    if (child.type === 'footnote' && !walk.resolution.noteOf.has(child)) resolveUnwrittenFootnote(walk, child, scope, scopeAt)
  })
}
