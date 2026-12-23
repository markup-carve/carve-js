// The bracket stack behind `comment-in-reference-label` (C2-I-076, C2-I-077, C2-I-089).
import { emptyMemo, type AttributeMemo, readAttributeBlock } from '../src/attributes.ts'
import { escaped } from '../src/pair-marks.ts'
import { codePointAt, codePointBefore, isJoining, isWordCharacter } from '../src/unicode.ts'

/** What an opening bracket starts. `held` is a caret bracket that is an ordinary one only while a note holds it. */
export type BracketKind = 'label' | 'note' | 'extension' | 'pair' | 'held' | 'text'

/**
 * How a scan reads `[^` and `^[`: as the parse did, as ordinary brackets the way a note does, or each `[^` with a complete
 * label as a footnote reference.
 */
export type CaretReading = 'parsed' | 'inNote' | 'labels'

/** The stack at a position: how many brackets are open and the place of the innermost open note among them. */
export interface BracketMark {
  depth: number
  note: number | null
}

/** The unmatched `]` and `[` read on the way to a position. */
export interface Unmatched {
  closed: number
  opened: number
}

/** Where a reading starts: `from`, behind a `]` at `pairEnd` that closed an ordinary pair, with the kinds `below` open. */
export interface ReadingStart {
  from?: number
  pairEnd?: number
  /** The innermost last. */
  below?: readonly BracketKind[]
  /** Whether the reading stops at the opener of a braced comment or a code span. */
  atoms?: boolean
}

/** The opener of a braced comment or a code span at `at`, and the closer it waits for. */
export interface AtomOpener {
  at: number
  closer: string
}

export function backtickRun(text: string, at: number): number {
  let end = at
  while (text[end] === '`') end++
  return end - at
}

/** The text a scan reads: the source with its closed nodes masked, and the footnote references and notes of the parse. */
export interface BracketSource {
  readonly source: string
  readonly text: string
  /** The ends of the footnote references by their start. */
  readonly footnotes: ReadonlyMap<number, number>
  /** The ends of the inline footnotes by their start. */
  readonly notes: ReadonlyMap<number, number>
}

// C2-I-094: the name of an inline extension, whose bracket holds content and no label.
const EXTENSION_NAME = /^(?:[A-Za-z]|[A-Za-z_][\w-]*[A-Za-z0-9])$/
const NAME_CHAR = /[\w-]/
/** What stands before a `[` that is no ordinary pair, unless a caret follows it. */
const OPENS_OTHER = /^[\w^\]-]$/
const COMMENT_MARK = /[ \t\n\u00a0]%%/g
const MARKS = /[[\]{\\]/g
/** The marks with the openers of the atoms that may run on behind a comment read as text. */
const ATOM_MARKS = /[[\]{\\`]/g

/** The first `]` from `from` on that no backslash escapes, or -1. */
export function nextClose(text: string, from: number): number {
  let at = text.indexOf(']', from)
  while (at >= 0 && escaped(text, at)) at = text.indexOf(']', at + 1)
  return at
}

/** C2-I-090, C2-I-129: whether the text before `at` ends in a character that no extension starts behind. */
export function barsExtension(text: string, at: number): boolean {
  if (at > 0 && text[at - 1] === ':') return !escaped(text, at - 1)
  return isWordCharacter(codePointBefore(text, at))
}

/** C2-I-076, C2-I-077: where a label of a content ends. The positions asked for only grow, so each end is found once. */
export class LabelEnds {
  private bracket = 0
  private comment = 0
  private readonly source: string

  constructor(source: string) { this.source = source }

  /** The `]` that closes a label opened at `at`, or -1 where a line comment or the end of the content comes first. */
  close(at: number): number {
    if (this.bracket <= at) this.bracket = orEnd(nextClose(this.source, at), this.source)
    if (this.comment <= at) this.comment = this.nextComment(at)
    return this.bracket < this.comment ? this.bracket : -1
  }

  /** C2-I-087: `[^]` has no label, so its `[` is text. */
  isEmptyFootnote(at: number): boolean {
    const close = this.close(at)
    return close >= 0 && /^[ \t\r\n]*$/.test(this.source.slice(at + 2, close))
  }

  /** The last `]` or line comment mark from `from` to `to`, or `from - 1`: only a label opened behind it runs on to the end. */
  last(from: number, to: number): number {
    const text = this.source.slice(from, to)
    return from + Math.max(lastClose(text), lastComment(text))
  }

  private nextComment(from: number): number {
    COMMENT_MARK.lastIndex = from
    return COMMENT_MARK.exec(this.source)?.index ?? this.source.length
  }
}

function orEnd(found: number, source: string): number {
  return found < 0 ? source.length : found
}

function lastClose(text: string): number {
  let at = text.lastIndexOf(']')
  while (at >= 0 && escaped(text, at)) at = at === 0 ? -1 : text.lastIndexOf(']', at - 1)
  return at
}

/** The last `%%` behind a space, or -1. */
function lastComment(text: string): number {
  let at = text.lastIndexOf('%%')
  while (at > 0 && !' \t\n\u00a0'.includes(text[at - 1] ?? '')) at = text.lastIndexOf('%%', at - 1)
  return at > 0 ? at : -1
}

/** The bracket stack of a content, read on from comment to comment. */
export class OpenBrackets {
  private readonly part: BracketSource
  readonly reading: CaretReading
  private readonly text: string
  private readonly ends: LabelEnds
  private memo: AttributeMemo | null = null
  /** The open kinds; only the first `depth` count. */
  private readonly open: BracketKind[]
  private depthValue = 0
  /** The places of the open notes in the stack; the parsed reading keeps none. */
  private readonly openNotes: number[] = []
  /** The `[^` that open a footnote label where no note holds them, since the last `takeCarets()`. */
  private carets: number[] = []
  private at = 0
  private lineEnd = 0
  /** The last `]` that closed an ordinary pair, and the last that closed a note. */
  private pairEndValue = -2
  private lastNoteEndValue = -2
  /** The end of the outermost note of the parse read last. */
  private noteEnd = 0
  /** The end of the footnote reference read last; a `^[` in its label opens no note (C2-I-076). */
  private labelEnd = 0
  private readonly marks: RegExp
  /** The atom opener the reading stopped at. */
  private atomValue: AtomOpener | null = null

  constructor(part: BracketSource, reading: CaretReading, start: ReadingStart = {}) {
    this.part = part
    this.reading = reading
    this.at = start.from ?? 0
    this.pairEndValue = start.pairEnd ?? -2
    // A copy, not a spread into a call: the stack may hold hundreds of thousands of kinds.
    this.open = start.below === undefined ? [] : start.below.slice()
    this.depthValue = this.open.length
    this.marks = start.atoms === true ? ATOM_MARKS : MARKS
    this.text = part.text
    this.ends = new LabelEnds(part.source)
  }

  get depth(): number { return this.depthValue }
  get length(): number { return this.text.length }
  get pairEnd(): number { return this.pairEndValue }
  get lastNoteEnd(): number { return this.lastNoteEndValue }
  get atom(): AtomOpener | null { return this.atomValue }

  /** Reads the atom opener the reading stopped at as text. */
  skipAtom(): void {
    if (this.atomValue === null) return
    this.at = this.atomValue.at + (this.atomValue.closer[0] === '`' ? this.atomValue.closer.length : 2)
    this.atomValue = null
  }

  /** Reads on to `to` and returns the unmatched brackets on the way. */
  advance(to: number): Unmatched {
    const found: Unmatched = { closed: 0, opened: 0 }
    for (;;) {
      if (this.at < to) {
        this.marks.lastIndex = this.at
        this.at = this.marks.exec(this.text)?.index ?? this.text.length
      }
      if (this.at >= to) return found
      this.step(found)
      if (this.atomValue !== null) return found
    }
  }

  /** The kinds of the `count` open brackets below `depth`, the innermost last. */
  kindsBelow(depth: number, count: number): BracketKind[] {
    return this.open.slice(Math.max(0, Math.min(depth, this.depthValue) - count), Math.min(depth, this.depthValue))
  }

  /** Whether closing a bracket of `kind` ends an ordinary pair, which a label may follow. */
  private closesPair(kind: BracketKind | undefined): boolean {
    return kind === 'pair' || ((kind === 'note' || kind === 'held') && this.reading === 'inNote')
  }

  /** Reads on to `at` and marks the stack there. */
  mark(at: number): BracketMark {
    this.advance(at)
    return { depth: this.depthValue, note: this.openNotes.at(-1) ?? null }
  }

  /** The `[^` read since the last call that open a footnote label where no note holds them. */
  takeCarets(): number[] {
    const carets = this.carets
    this.carets = []
    return carets
  }

  private step(found: Unmatched): void {
    const at = this.at
    const mark = this.text[at]
    if (mark === '[') {
      const depth = this.depthValue
      this.at = this.openAt(at)
      found.opened += this.depthValue - depth
    } else if (mark === ']') {
      this.close(at)
      if (found.opened > 0) found.opened--
      else found.closed++
      this.at++
    } else if (mark === '{') {
      this.brace(at)
    } else if (mark === '`') {
      this.atomValue = { at, closer: '`'.repeat(backtickRun(this.text, at)) }
    } else {
      this.at += 2
    }
  }

  /** C2-I-043: an attribute block first; with atoms, then the opener of a braced or editorial comment (C2-I-025, C2-I-063). */
  private brace(at: number): void {
    this.memo ??= emptyMemo()
    const block = readAttributeBlock(this.part.source, at, this.lineEndAt(at), this.memo, null)
    if (block > at) {
      this.at = block
      return
    }
    const kind = this.text[at + 1]
    // C2-I-050: the mark of a comment opener before a combining mark is text. C2-I-063: `{##}` holds nothing, so it is text.
    const opener = this.marks === ATOM_MARKS && (kind === '%' || kind === '#')
      && !isJoining(codePointAt(this.text, at + 2, this.text.length)) && !(kind === '#' && this.text.startsWith('#}', at + 2))
    if (opener) this.atomValue = { at, closer: `${kind}}` }
    else this.at = at + 1
  }

  private lineEndAt(at: number): number {
    if (this.lineEnd <= at) {
      const feed = this.part.source.indexOf('\n', at)
      this.lineEnd = feed < 0 ? this.text.length : feed
    }
    return this.lineEnd
  }

  private close(at: number): void {
    if (this.depthValue === 0) return
    const kind = this.open[--this.depthValue]
    if (kind === 'note') {
      this.openNotes.pop()
      this.lastNoteEndValue = at
    }
    if (this.closesPair(kind)) this.pairEndValue = at
  }

  /** Opens the `[` at `at` and returns where to read on: a complete label is passed whole (C2-I-076). */
  private openAt(at: number): number {
    const held = this.reading === 'inNote' || (this.reading === 'parsed' && at < this.noteEnd)
    let kind = this.kind(at, held)
    if (kind === 'text') return at + 1
    if (kind === 'label') return Math.max(this.ends.close(at), at) + 1
    if (kind === 'note') {
      this.noteEnd = Math.max(this.noteEnd, this.part.notes.get(at - 1) ?? 0)
      if (at < this.labelEnd || (held && this.reading === 'parsed')) kind = 'held'
      else if (this.reading !== 'parsed') this.openNotes.push(this.depthValue)
    }
    this.open[this.depthValue++] = kind
    return at + 1
  }

  private kind(at: number, held: boolean): BracketKind {
    const next = this.text[at + 1] ?? ''
    if (next !== '^' && !OPENS_OTHER.test(this.text[at - 1] ?? '')) return 'pair'
    if (this.followsExtensionName(at)) return 'extension'
    const before = this.markBefore(at)
    // `{^` opens a superscript.
    if (before === '^' && this.markBefore(at - 1) !== '{') return 'note'
    if (next === '^' && before !== '!') return this.caretKind(at, held)
    // A caret pair read as an ordinary one may carry a label that is no node of the parse; it is passed whole (C2-I-076).
    const label = this.reading === 'inNote' && this.pairEndValue === at - 1 && next !== '@' && next !== '^'
    return label && this.ends.close(at) >= 0 ? 'label' : 'pair'
  }

  /** What a `[^` opens, which a note may hold. */
  private caretKind(at: number, held: boolean): BracketKind {
    this.labelEnd = Math.max(this.labelEnd, this.part.footnotes.get(at) ?? 0)
    this.carets.push(at)
    return held ? 'held' : this.footnoteKind(at)
  }

  /** What a `[^` outside a note is: C2-I-087 and C2-I-077 make it text where its label is empty or cut. */
  private footnoteKind(at: number): BracketKind {
    if (this.part.footnotes.has(at)) return 'label'
    if (this.ends.close(at) < 0 || this.ends.isEmptyFootnote(at)) return 'text'
    return this.reading === 'labels' ? 'label' : 'pair'
  }

  /** The character before `at` when no backslash escapes it. */
  private markBefore(at: number): string {
    return at > 0 && !escaped(this.text, at - 1) ? this.text[at - 1] ?? '' : ''
  }

  private followsExtensionName(at: number): boolean {
    let start = at
    while (start > 0 && NAME_CHAR.test(this.text[start - 1] ?? '')) start--
    const colon = start - 1
    return colon >= 0 && this.text[colon] === ':' && EXTENSION_NAME.test(this.text.slice(start, at))
      && !escaped(this.text, colon) && !barsExtension(this.text, colon)
  }
}
