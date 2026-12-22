// What resolution reads of content that is not written: unused footnote definitions and snippet definitions.
import { childNodes, type FootnoteNode, forEachSlot, type IncludeNode, type Node } from './ast.ts'
import { attributesAct } from './include.ts'
import type { Reference, Scope, Walk } from './resolve.ts'
import { alignColumns } from './resolve-columns.ts'
import { type Viewed, viewedSlots } from './resolve-views.ts'

export function visitReference(node: Reference, walk: Walk): void {
  if (node.key === undefined) return
  walk.references.push(node)
  if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
}

/** The scope of an included file inside a note, whose findings and notes stay out of the document. */
export type FileScope = (walk: Walk, node: IncludeNode, outer: Scope, reportDuplicates: boolean) => Scope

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
function resolveUnwrittenFootnote(walk: Walk, footnote: FootnoteNode, outer: Scope, fileScope: FileScope): void {
  const enter = (viewed: Viewed, scope: Scope) => viewedSlots(walk, viewed).map((below) => ({ viewed: below, scope }))
  const pending = enter({ node: footnote, rendered: false, active: true }, walk.scopes.get(footnote) ?? outer)
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { viewed, scope } = next
    const { node } = viewed
    readUnwritten(walk, viewed, scope)
    // C2-N-053: the content of an included file resolves in the scope of that file.
    const inner = node.type === 'include' && node.children !== undefined ? fileScope(walk, node, scope, false) : scope
    pending.push(...enter(viewed, inner))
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

function visitFile(walk: Walk, children: readonly Node[], scope: Scope, files: Set<Node>, fileScope: FileScope): void {
  children.forEach((child) => {
    if (child.type === 'include') {
      files.add(child)
      visitFile(walk, child.children ?? [], walk.scopes.get(child) ?? scope, files, fileScope)
    }
    if (child.type === 'footnote' && !walk.resolution.noteOf.has(child)) resolveUnwrittenFootnote(walk, child, scope, fileScope)
  })
}

export function visitUnwritten(walk: Walk, children: readonly Node[], scope: Scope, fileScope: FileScope): void {
  const files = new Set<Node>()
  visitFile(walk, children, scope, files, fileScope)
  // The scopes name every include that the walk reached, also one inside a container.
  for (const [node, file] of walk.scopes) {
    if (node.type === 'include' && !files.has(node)) visitFile(walk, node.children ?? [], file, files, fileScope)
  }
}
