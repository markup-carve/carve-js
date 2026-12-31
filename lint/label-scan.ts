// C2-I-077: whether a line comment starts inside a label that its text would close (the ruling on carve#8399). The parser
// answers: it reads the content again with the comment as text, and the label it then forms holds the comment.
import { exactReads, HASTY_READS } from '../src/alt-images.ts'
import { FLAG_SHORTCUT, FOOTNOTE_REF, LABEL } from '../src/inline-kinds.ts'
import { scanTokens } from '../src/inline-scan.ts'
import { acquireInlineState, type InlineState, releaseInlineState, TOKEN_A, TOKEN_B, TOKEN_C, TOKEN_WIDTH } from
  '../src/inline-state.ts'
import { escaped } from '../src/pair-marks.ts'

/** One inline content: the start and the end of each of its lines, without the prefixes of its containers. */
export interface ContentLines {
  source: string
  spans: readonly number[]
  cell: boolean
  /** C2-I-072: the keys of the shortcut references in the content, which only a definition forms. */
  definitions: ReadonlySet<string>
}

/**
 * Each comment is read as text in a read of its own over its content. A content may read this many characters again, or
 * this many times its length; past that a comment is read with the text from the start of the previous comment to
 * `NEAR` characters behind it. A read may take the passes that settle the images of the content and `SETTLING_PASSES`
 * more; notes that multiply those make it count as several.
 * The limit counts per content, so an incremental lint finds what a fresh one does.
 */
const FREE_READS = 1 << 15
const READS_PER_CONTENT = 8
const SETTLING_PASSES = 4
const NEAR = 128

/** The marks in a comment that start a comment. */
const COMMENT_MARKS = /(^|[ \t\n\r\u00a0])%%/g

/**
 * Behind the last `]`: a reference label glued to it, or a footnote label, whose `[` no `!` takes for an image. An escaped
 * mark counts, so a match is no proof.
 */
const STARTS_LABEL = /(?:^|\\)\]\[|(?:^|[^!]|\\!)\[\^/

/** The first `]` from `from` on that no backslash escapes, or -1. */
export function nextClose(text: string, from: number): number {
  let at = text.indexOf(']', from)
  while (at >= 0 && escaped(text, at)) at = text.indexOf(']', at + 1)
  return at
}

/** Tells for the line comments of one inline content, asked in source order, whether each starts inside a label. */
export class LabelScan {
  private readonly content: ContentLines
  /** The characters that whole contents may still read again. */
  private left: number
  /** The same for the comments whose label may open in an earlier one only; past it they are not reported. */
  private leftOver: number
  private readonly length: number
  private readonly passesPerRead: number
  /**
   * The first note or image opener. Behind it the text of a comment and what follows decide too, since the note or the
   * image may close there (C2-I-074, C2-I-089).
   */
  private readonly opener: number
  /** The place of the comment asked for last. */
  private previous: { start: number, end: number }
  /** The last `[` before the previous comment's end that no `]` follows, or -1. */
  private open = -1
  /** The first image opener. An image that forms takes the comments in its alt as source (C2-I-074). */
  private readonly image: number
  private cut: ReadonlySet<number> | null = null

  constructor(content: ContentLines) {
    this.content = content
    const from = content.spans[0] ?? 0
    const text = content.source.slice(from, content.spans.at(-1))
    this.previous = { start: from, end: from }
    this.length = text.length
    // The parser reads the content whole up to the bound, and then its parts, of which the last may be as long.
    this.passesPerRead = 2 * exactReads(text) + HASTY_READS + SETTLING_PASSES
    this.left = Math.max(FREE_READS, READS_PER_CONTENT * text.length)
    this.leftOver = this.left
    const opener = text.search(/[\^!]\[/)
    this.opener = opener < 0 ? Infinity : from + opener
    const image = opener < 0 ? -1 : text.indexOf('![', opener)
    this.image = image < 0 ? Infinity : from + image
  }

  /** Whether the line comment from `start` to `end` starts inside a label. Its text stays in the content. */
  interrupts(start: number, end: number): boolean {
    const { previous } = this
    this.previous = { start, end }
    if (!this.mayOpenLabel(previous, start)) return false
    const possible = this.followsLabelStart(previous.start, start)
    if (this.open < previous.end) {
      if (this.leftOver < this.length) return false
      const { holds, cost } = this.readWhole(start, end, possible)
      this.leftOver -= cost
      return holds
    }
    // C2-B-138: a comment alone on its line ends the atoms before it, which run on once it is text.
    const alone = /[\s>]/.test(this.content.source.charAt(start - 1))
    if (this.opener < start || alone) {
      if (this.left < this.length) return possible && readAsText(near(this.content, previous.start, end + NEAR), start, end).holds
      const { holds, cost } = this.readWhole(start, end, possible)
      this.left -= cost
      return holds
    }
    if (!possible) return false
    this.cut ??= cutComments(this.content)
    return this.cut.has(this.content.source.indexOf('%%', start))
  }

  /** Reads the whole content for a comment. One that no label can hold takes no read but costs one, so the bound falls alike. */
  private readWhole(start: number, end: number, possible: boolean): { holds: boolean, cost: number } {
    if (!possible) return { holds: false, cost: this.length }
    const { holds, read } = readAsText(this.content, start, end)
    return { holds, cost: Math.max(this.length, read / this.passesPerRead) }
  }

  /** Passes over a comment that starts in no label. */
  skip(start: number, end: number): void {
    this.previous = { start, end }
    this.open = -1
  }

  /**
   * A label ends at the first `]`, so one that runs on to `at` opens behind the last. It opens behind the last comment
   * too, unless an image takes that comment as source.
   */
  private mayOpenLabel(previous: { start: number, end: number }, at: number): boolean {
    this.open = previous.start < this.image ? -1 : this.lastOpen(previous.start, previous.end)
    this.open = this.lastOpen(previous.end, at)
    return this.open >= 0
  }

  /** Whether what could start a label stands behind the last `]` before `to`; the comment at `from` holds one (C2-I-076). */
  private followsLabelStart(from: number, to: number): boolean {
    const text = this.content.source.slice(from, to)
    let close = text.lastIndexOf(']')
    while (close > 0 && escaped(text, close)) close = text.lastIndexOf(']', close - 1)
    return STARTS_LABEL.test(text.slice(Math.max(close, 0)))
  }

  /** The last `[` before `to` that no `]` follows, where `open` is the one before `from`. */
  private lastOpen(from: number, to: number): number {
    const text = this.content.source.slice(from, to)
    const open = text.lastIndexOf('[')
    if (nextClose(text, Math.max(open, 0)) >= 0) return -1
    return open < 0 ? this.open : from + open
  }
}

/** The part of the content between `from` and `to`. */
function near(content: ContentLines, from: number, to: number): ContentLines {
  const spans: number[] = []
  // The first line that ends behind `from`.
  let low = 0
  let high = content.spans.length >> 1
  while (low < high) {
    const middle = (low + high) >> 1
    if ((content.spans[2 * middle + 1] ?? Infinity) > from) high = middle
    else low = middle + 1
  }
  for (let at = 2 * low; (content.spans[at] ?? Infinity) < to; at += 2) {
    spans.push(Math.max(content.spans[at] ?? 0, from), Math.min(content.spans[at + 1] ?? 0, to))
  }
  return { ...content, spans }
}

/** The places of the line comments that fail a label in the content as it stands. */
function cutComments({ source, spans, cell, definitions }: ContentLines): Set<number> {
  const state = acquireInlineState()
  try {
    state.definitions = definitions
    scanTokens(state, source, spans, 0, spans.length, true, cell)
    return new Set(state.labelComments.map((at) => sourceOffset(state, at)))
  } finally {
    releaseInlineState(state)
  }
}

interface TextRead {
  /** Whether a label holds the comment. */
  holds: boolean
  /** The characters that the passes read. */
  read: number
}

/** Reads the content with the comment from `start` to `end` as text. */
function readAsText({ source, spans, cell, definitions }: ContentLines, start: number, end: number): TextRead {
  const from = spans[0] ?? 0
  const text = source.slice(start, end).replace(COMMENT_MARKS, '$1\\%%')
  const content = source.slice(from, start) + text + source.slice(end, spans.at(-1))
  const longer = text.length - (end - start)
  const moved = spans.map((at) => at - from + (at >= end ? longer : 0))
  const mark = start - from + text.indexOf('\\%%')
  const state = acquireInlineState()
  try {
    state.definitions = definitions
    scanTokens(state, content, moved, 0, moved.length, true, cell)
    return { holds: holdsMark(state, mark), read: state.charactersRead }
  } finally {
    releaseInlineState(state)
  }
}

/** Whether a label that `state` read holds the character at `mark`. */
function holdsMark(state: InlineState, mark: number): boolean {
  const { tokens, tokenLength } = state
  for (let token = 0; token < tokenLength; token += TOKEN_WIDTH) {
    if (tokens[token] !== LABEL && tokens[token] !== FOOTNOTE_REF) continue
    // C2-I-072: a shortcut has no label of its own.
    if (tokens[token] === LABEL && tokens[token + TOKEN_C] === FLAG_SHORTCUT) continue
    const last = sourceOffset(state, tokens[token + TOKEN_B] ?? 0)
    if (last > mark) return sourceOffset(state, tokens[token + TOKEN_A] ?? 0) <= mark
  }
  return false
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
