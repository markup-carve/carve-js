// Which backticks of the quoted titles and values of a row line take a backslash (C2-B-169).
import type { WrittenRow } from './write-row-forms.ts'
import { ATTR_QUOTE, CODE_MARK, ESCAPE_MARK } from './write-tables.ts'

/** A backtick run of a line; an `optional` one stands in a quoted title or value, and each of its backticks can be escaped. */
interface Run {
  cell: number
  size: number
  /** Its length as an opener, which an escaped backtick does not count for. */
  opens: number
  optional: boolean
  /** How many of its first backticks an optional run escapes: none, one or all. */
  escapes: number
}

/** A piece of a segment: text as it is, an optional run, or a quote that stands only where one of the runs in it is escaped. */
type Piece = string | Run | readonly Run[]

/** Each pass reads the line again after the escapes of the one before; a row that needs more is reported as a loss. */
const MAX_PASSES = 8

/** Whether the character at `at` stands behind an odd run of backslashes. */
function isEscaped(text: string, at: number): boolean {
  let from = at
  while (text[from - 1] === ESCAPE_MARK) from--
  return (at - from) % 2 === 1
}

/** The runs and pieces of the segments of one line, from their spelling without and with every optional escape. */
class RowLine {
  readonly runs: Run[] = []
  private readonly cells: Piece[][] = []

  constructor(bare: readonly string[], ticked: readonly string[]) {
    bare.forEach((segment, cell) => this.cells.push(this.pieces(segment, ticked[cell] ?? segment, cell)))
  }

  /** The two spellings differ only by the backslashes of the optional runs and by quotes. */
  private pieces(bare: string, ticked: string, cell: number): Piece[] {
    const pieces: Piece[] = []
    let from = 0
    let at = 0
    let other = 0
    // The runs between the quotes that only the second spelling has.
    let value: Run[] | null = null
    while (at < ticked.length) {
      const char = ticked[at]
      if (char === bare[other]) {
        const size = char === CODE_MARK ? this.fixedRun(ticked, at, cell) : 1
        at += size
        other += size
        continue
      }
      pieces.push(ticked.slice(from, at))
      if (char === ATTR_QUOTE) {
        const quoted: Run[] = value ?? []
        pieces.push(quoted)
        value = value === null ? quoted : null
        at++
      } else {
        const run = this.optionalRun(ticked, at, cell)
        value?.push(run)
        pieces.push(run)
        at += 2 * run.size
        other += run.size
      }
      from = at
    }
    pieces.push(ticked.slice(from))
    return pieces
  }

  private fixedRun(ticked: string, at: number, cell: number): number {
    let size = 1
    while (ticked[at + size] === CODE_MARK) size++
    this.runs.push({ cell, size, opens: size - Number(isEscaped(ticked, at)), optional: false, escapes: 0 })
    return size
  }

  private optionalRun(ticked: string, at: number, cell: number): Run {
    let size = 1
    while (ticked[at + 2 * size] === ESCAPE_MARK && ticked[at + 2 * size + 1] === CODE_MARK) size++
    const run = { cell, size, opens: size, optional: true, escapes: 0 }
    this.runs.push(run)
    return run
  }

  /** The segments with the backslashes of the escaped runs. */
  written(): string[] {
    return this.cells.map(spelledPieces)
  }
}

function spelledPieces(pieces: readonly Piece[]): string {
  return pieces.map((piece) => {
    if (typeof piece === 'string') return piece
    if ('size' in piece) return (ESCAPE_MARK + CODE_MARK).repeat(piece.escapes) + CODE_MARK.repeat(piece.size - piece.escapes)
    return piece.some((run) => run.escapes > 0) ? ATTR_QUOTE : ''
  }).join('')
}

/** How the escapes of a row are chosen. */
export interface TickChoice {
  /** A run outside the titles and values may open the pair, as no text of the row is left to escape. */
  fixed: boolean
  /** No run of a value closes at one outside, which can be the opener of a code span with a pipe. */
  apart: boolean
  /** A run may escape its first backtick only, so that the others close at a run of its cell that has no escape. */
  partly: boolean
}

/** One reading of the runs of a line from left to right, as the search for the separating pipes reads them. */
class Pass {
  private readonly runs: readonly Run[]
  private readonly choice: TickChoice
  /** For each run the next one that closes it, and the next optional one that is not escaped. */
  private readonly closers: number[] = []
  private readonly options: number[] = []
  /** The last optional run outside a pair, by its length as an opener with its first backtick escaped. */
  private readonly longer = new Map<number, Run>()
  private readonly bySize = new Map<number, number[]>()
  private readonly cleared = new Set<number>()
  private changed = false
  /** The place of the closer of the last pair in one cell. */
  private closed = -1

  constructor(runs: readonly Run[], choice: TickChoice) {
    this.runs = runs
    this.choice = choice
    const next = new Map<number, number>()
    let option = -1
    for (const [at, run] of [...runs.entries()].reverse()) {
      this.closers[at] = next.get(run.opens) ?? -1
      this.options[at] = option
      // A backslash is content inside a code span, so a run of which only the first backtick is escaped closes as a whole.
      const size = run.opens === 0 ? 1 : run.size
      next.set(size, at)
      const same = this.bySize.get(size)
      if (same === undefined) this.bySize.set(size, [at])
      else same.push(at)
      if (run.optional && run.opens > 0) option = at
    }
  }

  /** Whether an escape was added, or null where a pair across cells has no escape that parts it. */
  run(): boolean | null {
    // The last optional run that closed in its cell: it may have taken the opener of a code span there.
    let taken: Run | null = null
    for (const [at, run] of this.runs.entries()) {
      const close = this.closerOf(at, run)
      if (close === undefined) continue
      if (close.cell !== run.cell) {
        if (!this.partCells(at, run, taken)) return null
      } else if (this.choice.apart && run.optional && !close.optional) this.escape(run)
      else {
        if (run.optional) taken = run
        this.closed = this.closers[at] ?? -1
      }
    }
    return this.changed
  }

  /** The run that closes `run`, or undefined in a pair and for a run that this pass has escaped. */
  private closerOf(at: number, run: Run): Run | undefined {
    if (at <= this.closed) return undefined
    if (run.optional) this.longer.set(run.size - 1, run)
    return run.opens === 0 ? undefined : this.runs[this.closers[at] ?? -1]
  }

  private partCells(at: number, run: Run, taken: Run | null): boolean {
    if (this.choice.partly && this.partLonger(run)) return true
    const opener = run.optional ? run : taken
    if (opener?.cell !== run.cell || opener.opens === 0) return this.choice.fixed && this.part(at, run)
    this.escape(opener)
    return true
  }

  /** Escapes the first backtick of an earlier run of the cell, which the run `closer` closes then. */
  private partLonger(closer: Run): boolean {
    const longer = this.longer.get(closer.size)
    if (longer?.cell !== closer.cell || longer.escapes === 1) return false
    this.escape(longer, 1)
    return true
  }

  /** Escapes other runs so that the run `at`, which has no escape, closes in its cell or nowhere. */
  private part(at: number, run: Run): boolean {
    if (run.opens > 1) return this.clear(run)
    const option = this.runs[this.options[at] ?? -1]
    if (option?.cell !== run.cell) return false
    this.escape(option)
    return true
  }

  private escape(run: Run, escapes = run.size): void {
    run.escapes = escapes
    run.opens = run.size - escapes
    this.changed = true
  }

  /** Escapes the runs of later cells that would close `opener`, so that none has its length. */
  private clear(opener: Run): boolean {
    if (this.cleared.has(opener.opens)) return true
    this.cleared.add(opener.opens)
    for (const at of this.bySize.get(opener.opens) ?? []) {
      const run = this.runs[at]
      if (run === undefined || run.cell <= opener.cell) return true
      if (!run.optional) return false
      this.escape(run)
    }
    return true
  }
}

/** The segments of one line in the spelling whose backticks pair in their own segment, or null where there is none. */
function pairedInCells(bare: readonly string[], ticked: readonly string[], choice: TickChoice): string[] | null {
  const line = new RowLine(bare, ticked)
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const changed = new Pass(line.runs, choice).run()
    if (changed === null) return null
    if (!changed) return line.written()
  }
  return null
}

/**
 * The row with as few escaped backticks in its titles and values as its cells need, or null: `bare` escapes none of
 * them and `ticked` every one. An escape for one cell can split a run that closes in another, so each run is chosen on
 * its own.
 */
export function partedRow(bare: WrittenRow, ticked: WrittenRow, choice: TickChoice): WrittenRow | null {
  const lines: string[][] = []
  let attribute = bare.attribute
  for (const [at, cells] of bare.lines.entries()) {
    const behind = at === 0 ? [bare.attribute] : []
    const parted = pairedInCells([...cells, ...behind], [...ticked.lines[at] ?? cells, ...at === 0 ? [ticked.attribute] : []], choice)
    if (parted === null) return null
    if (at === 0) attribute = parted.pop() ?? ''
    lines.push(parted)
  }
  return { ...bare, lines, attribute }
}

/** Where the attribute block that `spelled` holds starts at the end of `text`, whichever of its backticks are escaped. */
export function spelledBlockStart(text: string, spelled: string): number {
  const before = (from: string, end: number): number => {
    let at = end - 1
    while (from[at] === ATTR_QUOTE || (from[at + 1] === CODE_MARK && isEscaped(from, at + 1))) at--
    return at
  }
  let at = text.length
  let other = spelled.length
  for (;;) {
    other = before(spelled, other)
    if (other < 0) return at
    at = before(text, at)
    if (at < 0 || text[at] !== spelled[other]) return -1
  }
}
