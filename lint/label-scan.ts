// C2-I-077: whether a line comment starts inside a label that its text would close. One scan reads one inline content
// with its closed nodes masked, from comment to comment (the ruling on carve#8399: the finding stands where the brackets
// form a label once the comment is read as text).
import { childNodes, type Node } from '../src/ast.ts'
import { parse } from '../src/api.ts'
import { sourceLines } from '../src/lint-source.ts'
import { escaped } from '../src/pair-marks.ts'
import { AtomEnds } from './atom-ends.ts'
import { barsExtension, type BracketMark, type BracketSource, type CaretReading, LabelEnds, nextClose, OpenBrackets,
  type Unmatched } from './open-brackets.ts'

/** The nodes whose brackets pair with nothing outside them. */
export const CLOSED_NODES: readonly Node['type'][] = ['code', 'math', 'literal_inline', 'raw_inline', 'autolink', 'symbol',
  'link', 'image', 'span', 'inline_extension', 'critic_comment', 'comment', 'xref']
/** An open note changes a footnote reference inside it, so the scan reads both. */
export const CARET_NODES: readonly Node['type'][] = ['inline_footnote', 'footnote_ref']
const CLOSED: ReadonlySet<string> = new Set(CLOSED_NODES)

/** A node with its place in the source, in UTF-16 units. */
export interface PlacedNode {
  node: Node
  start: number
  end: number
}

/** Stands for a character of a closed node: no bracket, space or part of a name. */
const MASK = '\ufffc'
/** The end of a closed node that no sigil may follow. */
const WORD_MASK = 'x'
const NO_CHARS = new Uint32Array(0)

/** Whether no bracket of the node pairs outside it. C2-I-072: a shortcut reference is a pair a label behind it would take. */
export function isClosed(node: Node): boolean {
  return CLOSED.has(node.type) && !((node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut')
}

function isLineComment(node: Node): boolean {
  return node.type === 'comment' && node.form === 'line'
}

/** The nodes below `node` that are no text, in tree order, placed by `chars`. */
export function placedBelow(node: Node, chars: Uint32Array, length: number): PlacedNode[] {
  const placed: PlacedNode[] = []
  const visit = (parent: Node): void => {
    for (const child of childNodes(parent)) {
      if (child.type === 'text') continue
      if (child.pos !== undefined) {
        placed.push({ node: child, start: chars[child.pos.startOffset] ?? 0, end: chars[child.pos.endOffset] ?? length })
      }
      visit(child)
    }
  }
  visit(node)
  return placed
}

/** A part of the source with its closed nodes masked character for character. Offsets count from the start of the part. */
class BracketText implements BracketSource {
  readonly source: string
  readonly text: string
  readonly footnotes = new Map<number, number>()
  readonly notes = new Map<number, number>()
  /** The ends of the line comments. */
  readonly commentEnds: number[] = []
  private readonly masked: string[] = []
  private maskedLength = 0
  private previousEnd = -1
  private bars = false
  /** What follows the content of the open nodes that hold a line comment, the innermost last. */
  private readonly tails: [number, number][] = []

  private readonly chars: Uint32Array
  private readonly from: number

  /** `chars` maps the byte offsets of the nodes to `document`. */
  constructor(document: string, chars: Uint32Array, from: number, to: number, nodes: readonly PlacedNode[]) {
    this.source = document.slice(from, to)
    this.chars = chars
    this.from = from
    const comments: number[] = []
    for (const { node, start, end } of nodes) {
      if (!isLineComment(node)) continue
      comments.push(start - from)
      this.commentEnds.push(end - from)
    }
    let next = 0
    for (const placed of nodes) {
      if (placed.end <= from || placed.end > to) continue
      const start = placed.start - from
      const end = placed.end - from
      this.maskTails(start)
      while ((comments[next] ?? start) < start) next++
      this.read(placed.node, start, end, (comments[next] ?? end) < end)
    }
    this.maskTails(this.source.length)
    this.text = this.masked.join('') + this.source.slice(this.maskedLength)
  }

  private read(node: Node, start: number, end: number, holdsComment: boolean): void {
    if (node.type === 'footnote_ref') this.footnotes.set(start, end)
    else if (node.type === 'inline_footnote') this.notes.set(start, end)
    else if (!isClosed(node)) return
    else if (!holdsComment || node.type === 'comment') this.mask(start, end, node)
    else this.holdTail(node, start, end)
  }

  /** At the comment the node is still open: its content is read, and only what follows it is masked. */
  private holdTail(node: Node, start: number, end: number): void {
    const last = childNodes(node).at(-1)?.pos
    const lastEnd = last === undefined ? start : Math.max(start, (this.chars[last.endOffset] ?? 0) - this.from)
    const close = nextClose(this.source, lastEnd)
    if (close >= 0 && close + 1 < end) this.tails.push([close + 1, end])
  }

  /** Masks the tails that start before `before`. */
  private maskTails(before: number): void {
    for (let tail = this.tails.at(-1); tail !== undefined && tail[0] < before; tail = this.tails.at(-1)) {
      this.tails.pop()
      this.mask(tail[0], tail[1], null)
    }
  }

  private mask(start: number, end: number, node: Node | null): void {
    let at = this.maskedLength
    if (end <= at) return
    if (start > at) {
      this.masked.push(this.source.slice(at, start))
      at = start
    }
    if (start !== this.previousEnd) this.bars = start > 0 && barsExtension(this.source, start)
    this.previousEnd = end
    // A braced comment leaves what stands before it to decide.
    this.bars = (node?.type === 'symbol' && this.source[end - 1] === ':') || (node?.type === 'comment' && this.bars)
    this.masked.push(MASK.repeat(end - at - 1) + (this.bars ? WORD_MASK : MASK))
    this.maskedLength = end
  }
}

/** The marks of the two caret readings at one position. */
interface ReadingMarks {
  inNote: BracketMark
  labels: BracketMark
}

/** The two caret readings of a part that holds a `^[`. */
class CaretReadings {
  readonly inNote: OpenBrackets
  readonly labels: OpenBrackets
  private readonly part: BracketText
  /** The unmatched `]` behind each line comment by its end, for each reading. */
  private readonly closers = new Map<CaretReading, Map<number, number>>()
  /** The unmatched `]` behind each atom end, for each reading. */
  private readonly behindAtoms = new Map<CaretReading, Map<number, number>>()
  private readonly atomEnds: AtomEnds
  private readonly texts = new MaskedTexts()

  constructor(part: BracketText) {
    this.part = part
    this.atomEnds = new AtomEnds(part.source)
    this.inNote = new OpenBrackets(part, 'inNote')
    this.labels = new OpenBrackets(part, 'labels')
  }

  /** Reads on to `at` and marks both stacks there; asked in source order. */
  marks(at: number): ReadingMarks {
    return { inNote: this.inNote.mark(at), labels: this.labels.mark(at) }
  }

  advance(to: number): void {
    this.inNote.advance(to)
    this.labels.advance(to)
  }

  /**
   * Whether a caret bracket is an ordinary one: a note holds it, or a note closes only because the label behind the caret
   * takes the brackets in it, and then both are text (C2-I-089).
   */
  holdsCaret(marks: ReadingMarks, comment: CommentText): boolean {
    return this.isHeld('inNote', marks.inNote, false, comment) || this.isHeld('labels', marks.labels, true, comment)
  }

  /**
   * C2-I-089: whether a note open at a mark closes once the text of the comment is read, also behind it. With `label` a
   * label starts at the mark, and the first `]` of the comment closes it.
   */
  isHeld(reading: 'inNote' | 'labels', mark: BracketMark, label: boolean, comment: CommentText): boolean {
    if (mark.note === null) return false
    const brackets = this[reading]
    const depth = label ? mark.depth : brackets.depth
    const read = commentBrackets(comment.text, label, brackets, depth, this.texts,
      (closer) => this.atomEnds.close(closer, comment.end))
    // A `]` that ends the comment and closes an ordinary pair lets a `[` behind the comment open a label (C2-I-076).
    const behind = read.atomEnd < 0 ? this.closersFrom(comment.end, reading, read.endsPair)
      : this.closersBehindAtom(read.atomEnd, reading)
    return depth - mark.note <= read.closed + Math.max(0, behind - read.opened)
  }

  /**
   * The unmatched `]` behind an atom that ends at `at`. The rest of its line is parsed again, since the atom moves the
   * atoms there, and an atom that opens there and closes on a later line is passed the same way.
   */
  private closersBehindAtom(at: number, reading: CaretReading): number {
    let known = this.behindAtoms.get(reading)
    if (known === undefined) {
      known = new Map()
      this.behindAtoms.set(reading, known)
    }
    // The chain of atom ends behind `at` up to one already counted; each end is counted once.
    const chain: { at: number, line: Unmatched }[] = []
    let behind: number | undefined
    for (let from = at; behind === undefined;) {
      behind = known.get(from)
      if (behind !== undefined) break
      const feed = this.part.source.indexOf('\n', from)
      const lineEnd = feed < 0 ? this.part.source.length : feed
      // The letter keeps the text from starting a block.
      const line = new OpenBrackets(this.texts.get(`x${this.part.source.slice(from, lineEnd)}`), reading, { atoms: true })
      const read = readAtoms(line, (closer) => this.atomEnds.close(closer, lineEnd))
      chain.push({ at: from, line: read })
      if (read.atomEnd < 0) behind = this.closersFrom(lineEnd, reading, false)
      else from = read.atomEnd
    }
    for (let index = chain.length - 1; index >= 0; index--) {
      const step = chain[index]
      if (step === undefined) continue
      behind = step.line.closed + Math.max(0, behind - step.line.opened)
      known.set(step.at, behind)
    }
    return behind
  }

  /**
   * The unmatched `]` from `at` to the end of the content; `at` is the end of a line comment or of an atom behind one.
   * With `pairEnd` the `]` before `at` closed an ordinary pair.
   */
  private closersFrom(at: number, reading: CaretReading, pairEnd: boolean): number {
    let closers = this.closers.get(reading)
    if (closers === undefined) {
      closers = closersOf(this.part, reading)
      this.closers.set(reading, closers)
    }
    const label = pairEnd && this.part.text[at] === '['
    const known = label ? undefined : closers.get(at)
    if (known !== undefined) return known
    // Read on to the next comment end, which the table knows.
    const next = firstAfter(this.part.commentEnds, at)
    const brackets = new OpenBrackets(this.part, reading, { from: at, pairEnd: label ? at - 1 : -2 })
    const { closed, opened } = brackets.advance(next ?? this.part.text.length)
    const behind = closed + Math.max(0, (next === undefined ? 0 : closers.get(next) ?? 0) - opened)
    if (!label) closers.set(at, behind)
    return behind
  }
}

/** The bracket readings of one part, made for its first comment that hides a `]`. */
interface Readings {
  part: BracketText
  parsed: OpenBrackets
  /** Null where the part holds no `^[`. */
  carets: CaretReadings | null
}

/** Tells for the line comments of one inline content, asked in source order, whether each starts inside a label. */
export class LabelScan {
  private readonly document: string
  private readonly chars: Uint32Array
  private readonly from: number
  private readonly to: number
  private readonly nodes: () => readonly PlacedNode[]
  private readonly source: string
  private readonly ends: LabelEnds
  private readings: Readings | null = null
  /** The end of the comment asked for last. */
  private floor = 0

  /** `nodes` gives the nodes of the part in tree order; it is asked only once a comment may start in a label. */
  constructor(document: string, chars: Uint32Array, from: number, to: number, nodes: () => readonly PlacedNode[]) {
    this.document = document
    this.chars = chars
    this.from = from
    this.to = to
    this.nodes = nodes
    this.source = document.slice(from, to)
    this.ends = new LabelEnds(this.source)
  }

  /** Whether the line comment from `start` to `end` (offsets in the document) starts inside a label. */
  interrupts(start: number, end: number): boolean {
    start -= this.from
    end -= this.from
    const last = this.ends.last(this.floor, start)
    this.floor = end
    // No `]` stands behind the last end, so a label there follows it directly or is a footnote label.
    if (this.source[last + 1] !== '[' && !this.source.slice(last + 1, start).includes('[^')) return false
    const readings = this.readings ??= this.read()
    readings.parsed.takeCarets()
    readings.parsed.advance(start)
    // The first `[^` behind the last end that opens a footnote label where no note holds it.
    const caret = readings.parsed.takeCarets().find((at) => at > last)
    const { carets } = readings
    // Taken in source order: a scan only reads on.
    const marks = carets?.marks(last + 1) ?? null
    const caretMarks = caret === undefined ? null : carets?.marks(caret) ?? null
    carets?.advance(start)
    const comment = { text: this.source.slice(start, end), end }
    if (inReferenceLabel(readings, last, marks, comment)) return true
    return caret !== undefined && !(caretMarks !== null && carets?.holdsCaret(caretMarks, comment) === true)
  }

  private read(): Readings {
    const part = new BracketText(this.document, this.chars, this.from, this.to, this.nodes())
    return { part, parsed: new OpenBrackets(part, 'parsed'), carets: part.text.includes('^[') ? new CaretReadings(part) : null }
  }
}

/** Whether the `[` behind `last` opens the label of a full reference that the comment cuts. */
function inReferenceLabel({ part, parsed, carets }: Readings, last: number, marks: ReadingMarks | null,
  comment: CommentText): boolean {
  // C2-I-078: a label that starts with an at-sign or a caret is no reference label.
  const after = part.text[last + 2] ?? ''
  if (part.text[last + 1] !== '[' || after === '@' || after === '^') return false
  const pairInNote = carets?.inNote.pairEnd === last
  if (marks !== null && carets?.isHeld('inNote', marks.inNote, pairInNote, comment) === true) return pairInNote
  if (parsed.pairEnd === last) return true
  if (!pairInNote || carets === null) return false
  // C2-I-089: a note that closes only because a caret pair in it opens is text, and the caret pairs are ordinary.
  return (parsed.lastNoteEnd === last && carets.inNote.lastNoteEnd !== last)
    || (marks !== null && carets.isHeld('labels', marks.labels, false, comment))
}

/** A line comment read as text, which ends at `end` in the part. */
interface CommentText {
  text: string
  end: number
}

/**
 * The brackets of a comment read as text, whether its last character is a `]` that closes an ordinary pair, and the end
 * of an atom that opens in it and closes behind it, or -1.
 */
interface CommentBrackets extends Unmatched {
  endsPair: boolean
  atomEnd: number
}

/** Masks texts read as content. One comment is asked for up to three readings and lines repeat, so short texts are kept. */
class MaskedTexts {
  private readonly kept = new Map<string, BracketText>()

  get(text: string): BracketText {
    const kept = this.kept.get(text)
    if (kept !== undefined) return kept
    // Without a mark that starts a node, no node moves a bracket and no offset needs mapping.
    const chars = /[`{<(:[%]/.test(text) ? sourceLines(text).chars : null
    const placed = chars === null ? [] : placedBelow(parse(text), chars, text.length)
    const ends = new Set(placed.map(({ end }) => end))
    // A link right behind a bare `]` may be a label in the content around (C2-I-076), so its brackets are read.
    const nodes = placed.filter(({ node, start }) =>
      !(node.type === 'link' && text[start - 1] === ']' && !escaped(text, start - 1) && !ends.has(start)
        // C2-I-078: a label that starts with an at-sign or a caret is no reference label.
        && text[start + 1] !== '@' && text[start + 1] !== '^'))
    const masked = new BracketText(text, chars ?? NO_CHARS, 0, text.length, nodes)
    if (text.length > KEPT_LENGTH) return masked
    if (this.kept.size >= KEPT_COUNT) this.kept.clear()
    this.kept.set(text, masked)
    return masked
  }
}

/** The longest text that a scan keeps masked; longer ones are the rest of a line behind an atom, read once. */
const KEPT_LENGTH = 4096
/** The most texts a scan keeps at once. */
const KEPT_COUNT = 256

/**
 * The unmatched `]` and `[` of a comment when its text is content, read on the stack of `outer` up to `depth`. With
 * `label` the text up to the first `]` is a label.
 */
function commentBrackets(comment: string, label: boolean, outer: OpenBrackets, depth: number, texts: MaskedTexts,
  closeAtom: (closer: string) => number): CommentBrackets {
  const close = label ? nextClose(comment, 0) : -1
  const from = label ? Math.max(close, 0) + 1 : 0
  // The letter keeps the text from starting a block; with the percent signs changed no comment starts in it.
  const text = `x${comment.slice(from).replaceAll('%%', 'xx')}`
  // Only as many brackets below as the text has closers can close in it.
  const below = outer.kindsBelow(depth, text.split(']').length - 1)
  const brackets = new OpenBrackets(texts.get(text), outer.reading, { below, atoms: true })
  const read = readAtoms(brackets, closeAtom)
  return { ...read, endsPair: read.atomEnd < 0 && brackets.pairEnd === text.length - 1 }
}

/**
 * Reads to the end of the text. An atom that opens there and closes behind the text ends the reading; one that never
 * closes is text.
 */
function readAtoms(brackets: OpenBrackets, closeAtom: (closer: string) => number): Unmatched & { atomEnd: number } {
  const length = brackets.length
  let found = brackets.advance(length)
  for (let atom = brackets.atom; atom !== null; atom = brackets.atom) {
    const atomEnd = closeAtom(atom.closer)
    if (atomEnd >= 0) return { ...found, atomEnd }
    brackets.skipAtom()
    found = joined(found, brackets.advance(length))
  }
  return { ...found, atomEnd: -1 }
}

/** The unmatched brackets of two readings one after the other. */
function joined(first: Unmatched, second: Unmatched): Unmatched {
  return {
    closed: first.closed + Math.max(0, second.closed - first.opened),
    opened: second.opened + Math.max(0, first.opened - second.closed),
  }
}

/** The first of the ascending `values` above `at`. */
function firstAfter(values: readonly number[], at: number): number | undefined {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((values[middle] ?? Infinity) > at) high = middle
    else low = middle + 1
  }
  return values[low]
}

/** The unmatched `]` behind the end of each line comment of `part`, read backward from the end of the content. */
function closersOf(part: BracketText, reading: CaretReading): Map<number, number> {
  const brackets = new OpenBrackets(part, reading)
  const { commentEnds } = part
  brackets.advance(commentEnds[0] ?? 0)
  const parts = [...commentEnds.slice(1), part.text.length].map((end) => brackets.advance(end))
  const closers = new Map<number, number>()
  let behind = 0
  for (let index = commentEnds.length - 1; index >= 0; index--) {
    const unmatched = parts[index]
    const commentEnd = commentEnds[index]
    if (unmatched === undefined || commentEnd === undefined) continue
    behind = unmatched.closed + Math.max(0, behind - unmatched.opened)
    closers.set(commentEnd, behind)
  }
  return closers
}
