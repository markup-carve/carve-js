// U-450: 0.1 and 0.2 read runs of `<`, `>`, `!`, `-` and `=` differently (C2-I-115, C2-I-117).
// Each differing run is written as the characters 0.1 wrote; the caller checks the complete HTML.
import { compareHtmlExact } from './compare.ts'
import { applyEdits, type Edit } from './edits.ts'
import { html01, html02 } from './engines.ts'
import { type Prose, prose02, type UnusedNote } from './prose-ranges.ts'

const RUN = /[<>!=-]+/gu
const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'" }

/** The text of a one-paragraph render, tags removed and entities decoded. */
function paragraphText(html: string): string {
  return html.replace(/<[^>]*>/gu, '').replace(/&(?:lt|gt|amp|quot|#39);/gu, (entity) => ENTITIES[entity] ?? entity).trim()
}

/** A straight quote beside a run curls, so the neighbors of a run compare with straight quotes. */
function withStraightQuotes(text: string): string {
  return text.replace(/[\u201c\u201d]/gu, '"').replace(/[\u2018\u2019]/gu, "'")
}

class ArrowRuns {
  private readonly texts = new Map<string, string | null>()

  /** What `run` between `before` and `after` reads as in one engine, or null when the probe is unclear. */
  private read(before: string, run: string, after: string, old: boolean): string | null {
    const probe = `x${before}${run}${after}x\n`
    const key = `${old ? 1 : 2}\u0000${probe}`
    const known = this.texts.get(key)
    if (known !== undefined) return known
    let text: string | null = null
    try {
      const read = withStraightQuotes(paragraphText(old ? html01(probe) : html02(probe, false)))
      const head = withStraightQuotes(`x${before}`)
      const tail = withStraightQuotes(`${after}x`)
      if (read.startsWith(head) && read.endsWith(tail) && read.length >= head.length + tail.length) {
        text = read.slice(head.length, read.length - tail.length)
      }
    } catch { text = null }
    this.texts.set(key, text)
    return text
  }

  /** A 0.2 spelling of the text 0.1 wrote for the run, or null when the run reads the same or has none. */
  respell(before: string, run: string, after: string): string | null {
    const old = this.read(before, run, after, true)
    const now = this.read(before, run, after, false)
    if (old === null || now === null || old === now) return null
    for (const spelling of spellings(old)) {
      if (spelling !== run && this.read(before, spelling, after, false) === old) return spelling
    }
    return null
  }
}

/** The text itself, then one backslash before one ASCII character, then one before each. */
function* spellings(text: string): Generator<string> {
  yield text
  const ascii = [...text.matchAll(/[<>!=-]/gu)].map((match) => match.index)
  for (const at of ascii) yield `${text.slice(0, at)}\\${text.slice(at)}`
  if (ascii.length > 1) yield text.replace(/[<>!=-]/gu, '\\$&')
}

function neighbor(source: string, at: number): string {
  const char = source[at]
  return char === undefined || char === '\n' || char === '\r' ? ' ' : char
}

/** The edits for the runs of prose that hold an angle bracket or `!` and a hyphen or equals sign, outside escapes. */
function runEdits(source: string, prose: Prose): Edit[] {
  const runs = new ArrowRuns()
  const edits: Edit[] = []
  for (const [from, to] of prose.ranges) {
    for (const match of source.slice(from, to).matchAll(RUN)) {
      const [run] = match
      const start = from + match.index
      const end = start + run.length
      if (!/[<>!]/u.test(run) || !/[=-]/u.test(run) || source[start - 1] === '\\') continue
      const text = runs.respell(neighbor(source, start - 1), run, neighbor(source, end))
      if (text !== null) edits.push({ start, end, text, entry: 'U-450', sequence: edits.length })
    }
  }
  return edits
}

/** `edits` with the key of its definition as a label of its own for each link whose text they change. */
function withKeys(edits: readonly Edit[], prose: Prose): Edit[] {
  const out = [...edits]
  const pending = edits.values()
  let edit = pending.next().value
  for (const { start, labelEnd, key } of prose.keyed) {
    while (edit !== undefined && edit.start < start) edit = pending.next().value
    if (edit !== undefined && edit.start < labelEnd) {
      out.push({ start: labelEnd, end: labelEnd, text: key, entry: 'U-450', sequence: out.length })
    }
  }
  return inOrder(out)
}

function inOrder(edits: Edit[]): Edit[] {
  return edits.sort((a, b) => a.start - b.start)
}

/** What a document writes for its footnotes when `notes` are referenced at its start, or null when it writes none. */
function notesHtml(notes: readonly UnusedNote[], source: string, render: (source: string) => string): string | null {
  const html = render(`${notes.map(({ key }) => `[^${key}]`).join(' ')}\n\n${source}`)
  const at = html.indexOf('<section role="doc-endnotes"')
  return at < 0 ? null : html.slice(at)
}

type NoteEdits = [UnusedNote, Edit[]]

// Each failed check halves the footnotes it was about. This bounds the renders of a document with many of them.
const MAX_NOTE_CHECKS = 32

/** The HTML check does not see an unused footnote, so its edits stay only where it reads as in 0.1 once it is referenced. */
class NoteCheck {
  private checks = 0
  private kept: Edit[] = []
  private readonly input: string
  private readonly output: string
  private readonly shown: readonly Edit[]

  constructor(input: string, output: string, shown: readonly Edit[]) {
    this.input = input
    this.output = output
    this.shown = shown
  }

  /** The edits that stay, for the edits of each footnote. */
  accepted(groups: readonly NoteEdits[]): Edit[] {
    let open = groups.filter(([{ shadowed }]) => !shadowed)
    // A footnote that references another one reads as in 0.1 only once the edits of that one stay.
    for (let count = -1; count !== open.length && this.checks < MAX_NOTE_CHECKS;) {
      count = open.length
      open = this.rejected(open)
    }
    return this.kept
  }

  private rejected(groups: NoteEdits[]): NoteEdits[] {
    if (groups.length === 0 || this.checks++ >= MAX_NOTE_CHECKS) return groups
    const edits = groups.flatMap(([, own]) => own)
    if (this.reads(groups.map(([note]) => note), edits)) {
      this.kept = [...this.kept, ...edits]
      return []
    }
    if (groups.length === 1) return groups
    const half = groups.length >> 1
    return [...this.rejected(groups.slice(0, half)), ...this.rejected(groups.slice(half))]
  }

  private reads(notes: readonly UnusedNote[], edits: Edit[]): boolean {
    try {
      const old = notesHtml(notes, this.input, html01)
      const candidate = applyEdits(this.output, inOrder([...this.shown, ...this.kept, ...edits]))
      const next = notesHtml(notes, candidate, (source) => html02(source, false))
      return old !== null && next !== null && compareHtmlExact(old, next).equal
    } catch { return false }
  }
}

/** Whether a rescue that made `after` of `before` left each unused footnote as it read, or as it reads in 0.1. */
export function keepsUnusedNotes(input: string, before: string, after: string): boolean {
  const notes = prose02(before).unusedNotes.filter(({ shadowed }) => !shadowed)
  if (notes.length === 0) return true
  const read = (source: string): string | null => notesHtml(notes, source, (text) => html02(text, false))
  try {
    const next = read(after)
    if (next === read(before)) return true
    const old = notesHtml(notes, input, html01)
    return old !== null && next !== null && compareHtmlExact(old, next).equal
  } catch { return false }
}

/** The edits that the HTML shows, and those in each unused footnote. */
function byNote(edits: readonly Edit[], notes: readonly UnusedNote[]): { shown: Edit[], hidden: Map<UnusedNote, Edit[]> } {
  const shown: Edit[] = []
  const hidden = new Map<UnusedNote, Edit[]>()
  const pending = notes.values()
  let upcoming = pending.next().value
  let open: UnusedNote[] = []
  for (const edit of edits) {
    for (; upcoming !== undefined && upcoming.start <= edit.start; upcoming = pending.next().value) open.push(upcoming)
    open = open.filter(({ end }) => end > edit.start)
    const note = open.at(-1)
    const own = note === undefined ? shown : hidden.get(note)
    if (own !== undefined) own.push(edit)
    else if (note !== undefined) hidden.set(note, [edit])
  }
  return { shown, hidden }
}

interface Respelled {
  output: string
  /** The offset of the first run. */
  at: number
}

function applied(output: string, edits: Edit[]): Respelled | null {
  const [first] = edits
  return first === undefined ? null : { output: applyEdits(output, edits), at: first.start }
}

/** `output` with its arrow runs as 0.1 wrote them, or null when none differs. */
export function respellArrowRuns(input: string, output: string): Respelled | null {
  const prose = prose02(output)
  const { shown, hidden } = byNote(withKeys(runEdits(output, prose), prose), prose.unusedNotes)
  return applied(output, inOrder([...shown, ...new NoteCheck(input, output, shown).accepted([...hidden])]))
}

/** A respelled footnote and how many lines below its start the first run stands. */
interface RespelledNote {
  output: string
  key: string
  below: number
}

/** The runs of the unused footnotes alone, for an `output` whose HTML is that of 0.1. */
export function respellHiddenRuns(input: string, output: string): RespelledNote | null {
  if (!output.includes('[^') || !/[<>!][=-]|[=-][<>!]/u.test(output)) return null
  try {
    const prose = prose02(output)
    if (prose.unusedNotes.length === 0) return null
    const { hidden } = byNote(withKeys(runEdits(output, prose), prose), prose.unusedNotes)
    const respelled = applied(output, inOrder(new NoteCheck(input, output, []).accepted([...hidden])))
    if (respelled === null || html02(respelled.output, false) !== html02(output, false)) return null
    const { at } = respelled
    const note = prose.unusedNotes.filter(({ start, end }) => start <= at && at < end).at(-1)
    return note === undefined ? null
      : { output: respelled.output, key: note.key, below: output.slice(note.start, at).split('\n').length - 1 }
  } catch { return null }
}
