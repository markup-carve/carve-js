// C2-H-094: reach notes through written references, never through an authored ID.
// A reference belongs to the document (0) or to a numbered note body.
import type { Node } from './ast.ts'
import type { Note } from './resolve.ts'

export type NoteReference = Note['refs'][number]['node']
type Gone = Pick<ReadonlySet<Node>, 'has'>

// A renderer can place one node several times. A reference is gone only if a
// failure discarded it and no other occurrence was written.
export class ReferenceLog {
  private readonly discarded = new Set<Node>()
  private readonly written = new Set<Node>()
  private readonly log: [Set<Node>, Node][] = []

  private add(set: Set<Node>, node: Node): void {
    if (set.has(node)) return
    set.add(node)
    this.log.push([set, node])
  }

  discard(node: Node): void { this.add(this.discarded, node) }
  write(node: Node): void { this.add(this.written, node) }
  has(node: Node): boolean { return this.discarded.has(node) && !this.written.has(node) }

  get anyDiscarded(): boolean { return this.discarded.size > 0 }
  get position(): number { return this.log.length }

  rollback(position: number): void {
    for (const [set, node] of this.log.splice(position)) set.delete(node)
  }

  /** The body that held these references is written again. */
  forget(nodes: readonly Node[]): void {
    for (const node of nodes) this.written.delete(node)
  }
}

function reachedNotes(notes: readonly Note[], gone: Gone): Set<number> {
  const edges = new Map<number, Note[]>()
  for (const target of notes) {
    for (const { node, owner } of target.refs) {
      if (gone.has(node)) continue
      const list = edges.get(owner)
      if (list) list.push(target)
      else edges.set(owner, [target])
    }
  }
  const reached = new Set([0])
  for (const owner of reached) for (const target of edges.get(owner) ?? []) reached.add(target.number)
  return reached
}

export function writtenNotes(notes: readonly Note[], gone: Gone): Note[] {
  const written = reachedNotes(notes, gone)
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
