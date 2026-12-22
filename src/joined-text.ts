// The source of the text that the continuation rows of a table joined (C2-B-184). Such a text has no position (C2-A-158),
// but each of its pieces is one slice of the source, which lint and the writer read (C2-W-107).
import type { TextNode } from './ast.ts'

/** One slice of a joined text: where it starts in the value of the node, and its range in the source. */
export interface TextPiece {
  readonly at: number
  readonly start: number
  readonly end: number
}

/** The pieces per text, in source order. A join appends to them. */
export type JoinedText = Map<object, TextPiece[]>

/** The pieces of `text` before a join: those of earlier joins, or the text itself. */
export function piecesOf(joined: JoinedText, text: TextNode): TextPiece[] {
  if (text.pos === undefined) return joined.get(text) ?? []
  return [{ at: 0, start: text.pos.startOffset, end: text.pos.endOffset }]
}

/** Finds the source offsets of indexes of a text value that come in order, so no index is walked twice. */
export class SourceCursor {
  private readonly src: string
  private readonly value: string
  /** The `[start, end)` ranges of the value that stand in it as written, and the first one not yet passed. */
  private readonly atoms: readonly number[]
  private atom = 0
  private seen = 0
  private offset = 0

  constructor(src: string, value: string, atoms: readonly number[] | undefined) {
    this.src = src
    this.value = value
    this.atoms = atoms ?? []
  }

  /** Continues at index `seen` of the value, which stands at `offset` of the source. */
  moveTo(seen: number, offset: number): void {
    this.seen = seen
    this.offset = offset
  }

  /** The source offset of index `index`: outside an atom, an escape is two characters of source. */
  offsetOf(index: number): number {
    for (; this.seen < index; this.seen++, this.offset++) if (!this.verbatim() && this.escaped()) this.offset++
    return this.offset
  }

  private escaped(): boolean {
    return this.src[this.offset] === '\\' && this.src[this.offset + 1] === this.value[this.seen]
  }

  private verbatim(): boolean {
    while ((this.atoms[this.atom + 1] ?? Infinity) <= this.seen) this.atom += 2
    return (this.atoms[this.atom] ?? Infinity) <= this.seen
  }
}

/** Slices the pieces of a joined text by parts of its value that come in order: one pass over both. */
export class PieceSlicer {
  private readonly cursor: SourceCursor
  private readonly size: number
  private readonly pieces: readonly TextPiece[]
  private index = 0

  constructor(cursor: SourceCursor, size: number, pieces: readonly TextPiece[]) {
    this.cursor = cursor
    this.size = size
    this.pieces = pieces
    this.enter(0)
  }

  private enter(index: number): void {
    this.index = index
    const piece = this.pieces[index]
    if (piece !== undefined) this.cursor.moveTo(piece.at, piece.start)
  }

  /** The pieces of the part `[from, to)` of the value. */
  slice(from: number, to: number): TextPiece[] {
    const out: TextPiece[] = []
    for (let piece = this.pieces[this.index]; piece !== undefined && piece.at < to; piece = this.pieces[this.index]) {
      // One joining space stands between two pieces.
      const next = this.pieces[this.index + 1]
      const last = next === undefined ? this.size : next.at - 1
      const first = Math.max(from, piece.at)
      const end = Math.min(to, last)
      if (first < end) {
        const start = this.cursor.offsetOf(first)
        out.push({ at: first - from, start, end: end === last ? piece.end : this.cursor.offsetOf(end) })
      }
      if (last > to) break
      this.enter(this.index + 1)
    }
    return out
  }
}
