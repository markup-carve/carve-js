// C2-W-117: what no source gives back wherever it stands, by its shape alone. The comparison with the parse can stop in
// front of it, or name another loss beside it.
import { type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'

/** Whether `nodes[at]` is a braced comment on the line of a line comment, which takes it in. */
function isTakenIn(nodes: readonly Node[], at: number): boolean {
  const node = nodes[at]
  if (node?.type !== 'comment' || node.form !== 'braced') return false
  for (let front = at - 1; front >= 0; front--) {
    const before = nodes[front]
    if (before === undefined || isBreak(before)) return false
    if (before.type === 'comment' && before.form === 'line') return true
  }
  return false
}

/** C2-I-042: the source gives a class with white space back as two. */
const holdsSplitClass = (node: Node): boolean => node.attrs?.classes?.some((name) => /[ \t\r\n]/u.test(name)) === true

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
  const visit = (node: Node, path: string): void => {
    if (lost.has(path) && path !== '' && !isInlineParent(node)) return
    const part = lostPart(node)
    if (part !== undefined && !own.has(path) && (part === null || !own.has(`${path}/${part}`))) found.set(path, part)
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step)) return
      children.forEach((child, at) => {
        const place = single ? `${path}/${step}` : `${path}/${step}/${at}`
        if (!own.has(path) && !own.has(place) && isTakenIn(children, at)) found.set(place, null)
        visit(child, place)
      })
    }, undefined, document.extensions)
  }
  visit(document, '')
  return found
}
