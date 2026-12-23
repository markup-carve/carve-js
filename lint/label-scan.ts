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

/**
 * Each comment is read as text in a pass of its own, so a content takes only this many of them. Past that a comment is
 * reported where it cuts a label in the content as it stands.
 */
const MAX_TEXT_READS = 8
/** The marks in a comment that start a comment. */
const COMMENT_MARKS = /(^|[ \t\n\r\u00a0])%%/g

/** The first `]` from `from` on that no backslash escapes, or -1. */
export function nextClose(text: string, from: number): number {
  let at = text.indexOf(']', from)
  while (at >= 0 && escaped(text, at)) at = text.indexOf(']', at + 1)
  return at
}

/** Tells for the line comments of one inline content whether each starts inside a label. */
export class LabelScan {
  private readonly content: ContentLines
  /** Whether the text of a comment and what follows it may decide: a note or an image that closes there (C2-I-074, C2-I-089). */
  private readonly readsOn: boolean
  private reads = 0
  private cut: ReadonlySet<number> | null = null

  constructor(content: ContentLines) {
    this.content = content
    const { source, spans } = content
    this.readsOn = /[\^!]\[/.test(source.slice(spans[0], spans.at(-1)))
  }

  /** Whether the line comment from `start` to `end` starts inside a label. */
  interrupts(start: number, end: number): boolean {
    if (this.readsOn) {
      if (!this.mayOpenLabel(start)) return false
      if (this.reads++ < MAX_TEXT_READS) return labelHolds(this.content, start, end)
    }
    this.cut ??= cutComments(this.content)
    return this.cut.has(this.content.source.indexOf('%%', start))
  }

  /** A label ends at the first `]`, so one that runs on to `at` opens behind the last. */
  private mayOpenLabel(at: number): boolean {
    const { source, spans } = this.content
    const open = source.lastIndexOf('[', at - 1)
    if (open < (spans[0] ?? 0)) return false
    const close = nextClose(source, open)
    return close < 0 || close >= at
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
