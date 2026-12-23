// C2-I-077: whether a line comment starts inside a label that its text would close (the ruling on carve#8399). The parser
// answers: it reads the content again with the comment as text, and the label it then forms holds the comment.
import { FOOTNOTE_REF, LABEL } from '../src/inline-kinds.ts'
import { scanTokens } from '../src/inline-scan.ts'
import { acquireInlineState, type InlineState, releaseInlineState, TOKEN_A, TOKEN_B, TOKEN_WIDTH } from '../src/inline-state.ts'
import { escaped } from '../src/pair-marks.ts'

/** One inline content: the start and the end of each of its lines, without the prefixes of its containers. */
export interface ContentLines {
  source: string
  spans: readonly number[]
  cell: boolean
}

/** The characters that a document may read again whatever its length, and the times its length that it may at least. */
const FREE_READS = 1 << 18
const READS_PER_CHARACTER = 2

/**
 * The characters that the comments of one document may still read again: each is read as text in a pass of its own over
 * its content. Without any left a comment is reported where it cuts a label in the content as it stands.
 */
export class ReadBudget {
  private left: number

  constructor(length: number) { this.left = Math.max(FREE_READS, READS_PER_CHARACTER * length) }

  take(length: number): boolean {
    if (length > this.left) return false
    this.left -= length
    return true
  }
}

/** The marks in a comment that start a comment. */
const COMMENT_MARKS = /(^|[ \t\n\r\u00a0])%%/g

/** The first `]` from `from` on that no backslash escapes, or -1. */
export function nextClose(text: string, from: number): number {
  let at = text.indexOf(']', from)
  while (at >= 0 && escaped(text, at)) at = text.indexOf(']', at + 1)
  return at
}

/** Tells for the line comments of one inline content, asked in source order, whether each starts inside a label. */
export class LabelScan {
  private readonly content: ContentLines
  private readonly budget: ReadBudget
  private readonly length: number
  /**
   * The first note or image opener. Behind it the text of a comment and what follows decide too, since the note or the
   * image may close there (C2-I-074, C2-I-089).
   */
  private readonly opener: number
  /** The end of the comment asked for last. */
  private floor: number
  private cut: ReadonlySet<number> | null = null

  constructor(content: ContentLines, budget: ReadBudget) {
    this.content = content
    this.budget = budget
    const from = content.spans[0] ?? 0
    const text = content.source.slice(from, content.spans.at(-1))
    this.floor = from
    this.length = text.length
    const opener = text.search(/[\^!]\[/)
    this.opener = opener < 0 ? Infinity : from + opener
  }

  /** Whether the line comment from `start` to `end` starts inside a label. */
  interrupts(start: number, end: number): boolean {
    const mayOpen = this.mayOpenLabel(start)
    this.floor = end
    if (!mayOpen) return false
    // C2-B-138: a comment alone on its line ends the atoms before it, which run on once it is text.
    const alone = /[\s>]/.test(this.content.source.charAt(start - 1))
    if ((this.opener < start || alone) && this.budget.take(this.length)) return labelHolds(this.content, start, end)
    this.cut ??= cutComments(this.content)
    return this.cut.has(this.content.source.indexOf('%%', start))
  }

  /** A label ends at the first `]`, so one that runs on to `at` opens behind the last, and behind the last comment. */
  private mayOpenLabel(at: number): boolean {
    const before = this.content.source.slice(this.floor, at)
    const open = before.lastIndexOf('[')
    return open >= 0 && nextClose(before, open) < 0
  }
}

/** The places of the line comments that fail a label in the content as it stands. */
function cutComments({ source, spans, cell }: ContentLines): Set<number> {
  const state = acquireInlineState()
  try {
    scanTokens(state, source, spans, 0, spans.length, true, cell)
    return new Set(state.labelComments.map((at) => sourceOffset(state, at)))
  } finally {
    releaseInlineState(state)
  }
}

/** Whether a label holds the comment from `start` to `end` when the comment is read as text. */
function labelHolds({ source, spans, cell }: ContentLines, start: number, end: number): boolean {
  const from = spans[0] ?? 0
  const text = source.slice(start, end).replace(COMMENT_MARKS, '$1\\%%')
  const read = source.slice(from, start) + text + source.slice(end, spans.at(-1))
  const longer = text.length - (end - start)
  const moved = spans.map((at) => at - from + (at >= end ? longer : 0))
  const mark = start - from + text.indexOf('\\%%')
  const state = acquireInlineState()
  try {
    scanTokens(state, read, moved, 0, moved.length, true, cell)
    const { tokens, tokenLength } = state
    for (let token = 0; token < tokenLength; token += TOKEN_WIDTH) {
      if (tokens[token] !== LABEL && tokens[token] !== FOOTNOTE_REF) continue
      const last = sourceOffset(state, tokens[token + TOKEN_B] ?? 0)
      if (last > mark) return sourceOffset(state, tokens[token + TOKEN_A] ?? 0) <= mark
    }
    return false
  } finally {
    releaseInlineState(state)
  }
}

/** The place in the source of the offset `at` of the content that `state` read. */
function sourceOffset({ lineText, lineSource, lineCount }: InlineState, at: number): number {
  let low = 0
  let high = lineCount - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if ((lineText[middle] ?? Infinity) <= at) low = middle
    else high = middle - 1
  }
  return (lineSource[low] ?? 0) + at - (lineText[low] ?? 0)
}
