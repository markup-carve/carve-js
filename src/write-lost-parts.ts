// C2-W-117: what no source gives back wherever it stands, by its shape alone. The comparison with the parse can stop in
// front of it, or name another loss beside it.
import { type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'

/** Whether the source of a node ends a line, in a break or in a written value. `known` keeps the answers of the nodes below. */
function endsLine(node: Node, known: Map<Node, boolean>): boolean {
  const found = known.get(node)
  if (found !== undefined) return found
  const value = 'value' in node ? node.value : node.type === 'image' ? node.alt : node.type === 'citation_group' ? node.raw : undefined
  let ends = isBreak(node) || typeof value === 'string' && value.includes('\n')
  forEachSlot(node, (children, step) => {
    ends ||= writesSlotOf(node, step) && children.some((child) => endsLine(child, known))
  })
  known.set(node, ends)
  return ends
}

/** The indexes of the braced comments of `nodes` that stand on the line of a line comment, which takes them in. */
function takenIn(nodes: readonly Node[], known: Map<Node, boolean>): Set<number> {
  const found = new Set<number>()
  let inComment = false
  nodes.forEach((node, at) => {
    if (node.type === 'comment' && node.form === 'line') inComment = true
    else if (inComment) {
      if (node.type === 'comment' && node.form === 'braced') found.add(at)
      if (endsLine(node, known)) inComment = false
    }
  })
  return found
}

/** C2-I-042: the source splits a class at a space or a tab; a line feed ends its attribute block (C2-W-117). */
const holdsSplitClass = (node: Node): boolean => node.attrs?.classes?.some((name) => /[ \t\n]/u.test(name)) === true

type Part = 'dir' | 'attrs' | null

/** The unspellable part of `node` itself: a field, null for all of it, and undefined where there is none. */
function lostPart(node: Node): Part | undefined {
  if (node.type === 'ruby' && node.pairs.length === 0) return null
  if (node.type === 'paragraph' && node.dir !== undefined) return 'dir'
  return holdsSplitClass(node) ? 'attrs' : undefined
}

/** The parts of `document` without a source that `diagnostics` do not name. The report of a lost block stands for those in it. */
export function unreportedParts(document: DocumentNode, diagnostics: readonly Diagnostic[]): Map<string, Part> {
  const found = new Map<string, Part>()
  if (diagnostics.length === 0) return found
  const own = new Set(diagnostics.map(({ path }) => path))
  const lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' ? [path] : []))
  const known = new Map<Node, boolean>()
  const visit = (node: Node, path: string): void => {
    if (lost.has(path) && path !== '' && !isInlineParent(node)) return
    const part = lostPart(node)
    if (part !== undefined && !own.has(path) && (part === null || !own.has(`${path}/${part}`))) found.set(path, part)
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step)) return
      const taken = own.has(path) ? undefined : takenIn(children, known)
      children.forEach((child, at) => {
        const place = single ? `${path}/${step}` : `${path}/${step}/${at}`
        if (taken?.has(at) === true && !own.has(place)) found.set(place, null)
        visit(child, place)
      })
    }, undefined, document.extensions)
  }
  visit(document, '')
  return found
}
