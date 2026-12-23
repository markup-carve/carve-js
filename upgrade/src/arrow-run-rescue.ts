// U-450: 0.1 and 0.2 read runs of `<`, `>`, `!`, `-` and `=` differently (C2-I-115, C2-I-117).
// Each differing run is written as the characters 0.1 wrote; the complete HTML check decides.
import { compareHtmlExact } from './compare.ts'
import { html01, html02, literalRanges02 } from './engines.ts'
import { recordOf, type ReportRecord } from './report.ts'

const RUN = /[<>!=-]+/gu
const FENCE = /^ {0,3}(`{3,}|~{3,})/u
const CODE_SPAN = /(`+)(?:[^`]|(?!\1)`+)*?\1(?!`)/gu
const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'" }

interface Run {
  start: number
  end: number
  text: string
}

/** The text of a one-paragraph render, tags removed and entities decoded. */
function paragraphText(html: string): string {
  return html.replace(/<[^>]*>/gu, '').replace(/&(?:lt|gt|amp|quot|#39);/gu, (entity) => ENTITIES[entity] ?? entity).trim()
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
      const read = paragraphText(old ? html01(probe) : html02(probe, false))
      const head = `x${before}`
      const tail = `${after}x`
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

/** Offsets inside fenced code or a code span, where a run is not prose. A code span may cross lines, not blank ones. */
function codeRanges(source: string): [number, number][] {
  const ranges: [number, number][] = []
  let fence: string | null = null
  let offset = 0
  let chunk = -1
  const spans = (end: number): void => {
    if (chunk < 0) return
    for (const span of source.slice(chunk, end).matchAll(CODE_SPAN)) ranges.push([chunk + span.index, chunk + span.index + span[0].length])
    chunk = -1
  }
  for (const line of source.split('\n')) {
    const opener = FENCE.exec(line)?.[1]
    if (fence !== null) {
      ranges.push([offset, offset + line.length])
      if (opener !== undefined && opener[0] === fence[0] && opener.length >= fence.length) fence = null
    } else if (opener !== undefined) {
      spans(offset)
      fence = opener
      ranges.push([offset, offset + line.length])
    } else if (line.trim() === '') {
      spans(offset)
    } else if (chunk < 0) {
      chunk = offset
    }
    offset += line.length + 1
  }
  spans(source.length)
  return ranges
}

/** Runs that hold an angle bracket or `!` and a hyphen or equals sign, outside code and escapes. */
function candidateRuns(source: string): Run[] {
  // The parse adds what no line shows, such as a fence behind a footnote marker.
  const code = [...codeRanges(source), ...literalRanges02(source)]
  const runs: Run[] = []
  for (const match of source.matchAll(RUN)) {
    const start = match.index
    const end = start + match[0].length
    if (!/[<>!]/u.test(match[0]) || !/[=-]/u.test(match[0])) continue
    if (start > 0 && source[start - 1] === '\\') continue
    if (code.some(([from, to]) => start < to && end > from)) continue
    runs.push({ start, end, text: match[0] })
  }
  return runs
}

function neighbor(source: string, at: number): string {
  const char = source[at]
  return char === undefined || char === '\n' || char === '\r' ? ' ' : char
}

export function rescueArrowRuns(input: string, output: string, mismatch: ReportRecord): { output: string; record: ReportRecord } | null {
  const runs = new ArrowRuns()
  let candidate = ''
  let last = 0
  let changed = false
  for (const run of candidateRuns(output)) {
    const spelling = runs.respell(neighbor(output, run.start - 1), run.text, neighbor(output, run.end))
    if (spelling === null) continue
    candidate += output.slice(last, run.start) + spelling
    last = run.end
    changed = true
  }
  if (!changed) return null
  candidate += output.slice(last)
  try {
    if (!compareHtmlExact(html01(input), html02(candidate, false)).equal) return null
  } catch { return null }
  return { output: candidate, record: recordOf('U-450', mismatch.line,
    'an arrow or comparison run that 0.2 reads differently is written as the characters 0.1 wrote') }
}
