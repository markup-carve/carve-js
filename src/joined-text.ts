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

/** Slices the pieces of a joined text, whose source is `src`, by parts of its value that come in order: one pass over both. */
export class PieceSlicer {
  private readonly src: string
  private readonly value: string
  private readonly pieces: readonly TextPiece[]
  private index = 0
  /** The index of the value and the source offset that the scan of the current piece has reached. */
  private seen = 0
  private offset = -1

  constructor(src: string, value: string, pieces: readonly TextPiece[]) {
    this.src = src
    this.value = value
    this.pieces = pieces
  }

  /** The pieces of the part `[from, to)` of the value. */
  slice(from: number, to: number): TextPiece[] {
    const out: TextPiece[] = []
    for (let piece = this.pieces[this.index]; piece !== undefined && piece.at < to; piece = this.pieces[this.index]) {
      // One joining space stands between two pieces.
      const next = this.pieces[this.index + 1]
      const last = next === undefined ? this.value.length : next.at - 1
      const first = Math.max(from, piece.at)
      const end = Math.min(to, last)
      if (first < end) {
        const start = this.offsetOf(piece, first)
        out.push({ at: first - from, start, end: end === last ? piece.end : this.offsetOf(piece, end) })
      }
      if (last > to) break
      this.index++
      this.offset = -1
    }
    return out
  }

  /** The source offset of index `index` of the value: an escape is two characters of source. */
  private offsetOf(piece: TextPiece, index: number): number {
    if (this.offset < 0) {
      this.seen = piece.at
      this.offset = piece.start
    }
    for (; this.seen < index; this.seen++, this.offset++) {
      if (this.src[this.offset] === '\\' && this.src[this.offset + 1] === this.value[this.seen]) this.offset++
    }
    return this.offset
  }
}
