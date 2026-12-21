// C2-H-094: reach notes through written references, never through an authored ID.
// A reference belongs to the document (0) or to a numbered note body.
import type { Node } from './ast.ts'
import type { Note } from './resolve.ts'

export type NoteReference = Note['refs'][number]['node']
interface Edge { node: NoteReference, target: Note }

function outgoing(notes: readonly Note[], gone: ReadonlySet<Node>): Map<number, Edge[]> {
  const edges = new Map<number, Edge[]>()
  for (const target of notes) {
    for (const { node, owner } of target.refs) {
      if (gone.has(node)) continue
      const list = edges.get(owner)
      if (list) list.push({ node, target })
      else edges.set(owner, [{ node, target }])
    }
  }
  return edges
}

/** Follow each reference once. A writer may discard more references while it
 * writes an owner, before the traversal continues to that owner's children. */
export function* reachedNotes(notes: readonly Note[], gone: ReadonlySet<Node>): Generator<Note, void, void> {
  const edges = outgoing(notes, gone)
  const pending = new Set(edges.get(0)?.map(edge => edge.target))
  for (const note of pending) {
    yield note
    for (const edge of edges.get(note.number) ?? []) if (!gone.has(edge.node)) pending.add(edge.target)
  }
}

export function writtenNotes(notes: readonly Note[], gone: ReadonlySet<Node>): Note[] {
  const written = new Set([0])
  for (const note of reachedNotes(notes, gone)) written.add(note.number)
  const result: Note[] = []
  for (const note of notes) {
    if (!written.has(note.number)) continue
    const refs = note.refs.filter(({ node, owner }) => !gone.has(node) && written.has(owner))
    if (refs.length === note.refs.length) result.push(note)
    else {
      const refIds = note.refIds.filter((_, i) => {
        const ref = note.refs[i]
        return ref && !gone.has(ref.node) && written.has(ref.owner)
      })
      result.push({ ...note, refs, refIds })
    }
  }
  return result
}
