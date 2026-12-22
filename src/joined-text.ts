// The source of the text that the continuation rows of a table joined (C2-B-184). Such a text has no position (C2-A-158),
// but each of its pieces is one slice of the source, which lint and the writer read (C2-W-107).
import type { TextNode } from './ast.ts'

/** One slice of a joined text: where it starts in the value of the node, and its range in the source. */
export interface TextPiece {
  readonly at: number
  readonly start: number
  readonly end: number
}

export type JoinedText = Map<object, readonly TextPiece[]>

/** The pieces of `text` before a join: those of earlier joins, or the text itself. */
export function piecesOf(joined: JoinedText, text: TextNode): readonly TextPiece[] {
  if (text.pos === undefined) return joined.get(text) ?? []
  return [{ at: 0, start: text.pos.startOffset, end: text.pos.endOffset }]
}

/** The pieces of the part `[from, to)` of the value of a joined text, whose source is `src`. */
export function slicePieces(src: string, value: string, pieces: readonly TextPiece[], from: number, to: number): TextPiece[] {
  return pieces.flatMap((piece, index) => {
    // One joining space stands between two pieces.
    const next = pieces[index + 1]
    const last = next === undefined ? value.length : next.at - 1
    const first = Math.max(from, piece.at)
    const end = Math.min(to, last)
    if (first >= end) return []
    const start = sourceOffset(src, value, piece, first)
    return [{ at: first - from, start, end: end === last ? piece.end : sourceOffset(src, value, piece, end) }]
  })
}

/** The source offset of index `index` of the value: an escape is two characters of source. */
function sourceOffset(src: string, value: string, piece: TextPiece, index: number): number {
  let at = piece.start
  for (let seen = piece.at; seen < index; seen++, at++) if (src[at] === '\\' && src[at + 1] === value[seen]) at++
  return at
}
