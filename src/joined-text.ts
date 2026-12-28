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
