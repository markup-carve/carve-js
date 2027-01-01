// What resolution reads of content that is not written: unused footnote definitions and snippet definitions.
import { childNodes, type FootnoteNode, forEachSlot, type IncludeNode, type Node } from './ast.ts'
import { attributesAct } from './include.ts'
import type { Reference, Scope, Walk } from './resolve.ts'
import { alignColumns } from './resolve-columns.ts'
import { type Viewed, viewedSlots } from './resolve-views.ts'
import { COPY_SCOPE } from './snippet-marks.ts'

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

/** How the walk switches the file scope. */
interface FileScopes {
  /** C2-N-092: the scope of the file that holds the snippet definition of a copy. */
  ofCopy: (walk: Walk, origin: IncludeNode | null, current: Scope) => Scope
  /** C2-N-054: the scope of the file that `include` reads. */
  ofInclude: (walk: Walk, include: IncludeNode, outer: Scope) => Scope
}

/**
 * C2-A-109: a reference in a footnote definition that no reference uses, or that a duplicate lost to (C2-B-085), still
 * resolves, although the note is not written. Only its references and authored ids are read: it takes no number and no id.
 */
function resolveUnwrittenFootnote(walk: Walk, footnote: FootnoteNode, outer: Scope, files: FileScopes): void {
  const own = walk.scopes.get(footnote) ?? outer
  walk.scope = own
  const known = walk.identified.length
  let whole = true
  const pending = viewedSlots(walk, { node: footnote, rendered: false, active: true }).map((below) => ({ ...below, scope: own }))
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const origin = COPY_SCOPE.get(next.node)
    const scope = origin === undefined ? next.scope : files.ofCopy(walk, origin, next.scope)
    walk.scope = scope
    readUnwritten(walk, next)
    // A snippet copy can refer to a note in here, whose body was then read with the written notes.
    if (next.node.type === 'footnote' && walk.resolution.noteOf.has(next.node)) {
      whole = false
      continue
    }
    const inner = next.node.type === 'include' && next.node.children !== undefined ? files.ofInclude(walk, next.node, scope) : scope
    for (const below of viewedSlots(walk, next)) pending.push({ ...below, scope: inner })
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

export function visitUnwritten(walk: Walk, children: readonly Node[], top: Scope, files: FileScopes): void {
  const seen = new Set<FootnoteNode>()
  const resolve = (note: FootnoteNode, scope: Scope): void => {
    if (walk.resolution.noteOf.has(note) || seen.has(note)) return
    seen.add(note)
    resolveUnwrittenFootnote(walk, note, scope, files)
  }
  const visit = (nodes: readonly Node[], scope: Scope): void => nodes.forEach((node) => {
    if (node.type === 'include') visit(node.children ?? [], walk.scopes.get(node) ?? scope)
    if (node.type === 'footnote') resolve(node, scope)
  })
  visit(children, top)
  // An include can stand in another block, such as a quote. The walk kept the scope of each definition in such a file.
  for (const [node, scope] of [...walk.scopes]) if (node.type === 'footnote') resolve(node, scope)
}
