import type { DocumentNode } from '../../src/index.ts'

/** Put the top-level note definitions back into source order; the HTML note section lists them by first reference. */
export function orderNotesBySource(children: DocumentNode['children'], rank: (key: string) => number): void {
  const slots: number[] = []
  for (const [at, node] of children.entries()) if (node.type === 'footnote') slots.push(at)
  if (slots.length < 2) return
  const notes = slots.map(at => children[at]!).sort((left, right) =>
    rank((left as { key: string }).key) - rank((right as { key: string }).key))
  for (const [index, at] of slots.entries()) children[at] = notes[index]!
}

/** A rank from labels in source order; the first spelling of a label counts, and an unlisted label goes last. */
export function rankOf(keys: readonly string[], keyOf: (key: string) => string): (key: string) => number {
  const ranks = new Map<string, number>()
  for (const [index, key] of keys.entries()) if (!ranks.has(keyOf(key))) ranks.set(keyOf(key), index)
  return key => ranks.get(keyOf(key)) ?? keys.length
}
