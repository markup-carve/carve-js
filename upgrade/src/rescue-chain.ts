// The rescues in their order: each tries one spelling of the output, and the complete HTML of 0.1 decides.
import { compareHtmlExact } from './compare.ts'
import { type Context } from './context.ts'
import { type Edit, offsetBefore } from './edits.ts'
import { html01, html02 } from './engines.ts'
import { recordOf, type ReportRecord } from './report.ts'
import { lineOf, readLines } from './source.ts'
import { keepsUnusedNotes, respellArrowRuns, respellHiddenRuns } from './arrow-run-rescue.ts'
import { rescuePlus } from './plus-rescue.ts'
import { rescueQuote } from './quote-rescue.ts'
import { rescueFence } from './fence-rescue.ts'
import { rescueDescription } from './description-rescue.ts'
import { rescueEmptyDefinitionItem } from './definition-rescue.ts'
import { rescueCombinedInline } from './combined-inline-rescue.ts'
import { rescueBraceOpenerTags, rescueHeadingBraceTag } from './heading-brace-rescue.ts'
import { rescuePercent } from './percent-rescue.ts'
import { rescueMinor } from './minor-rescues.ts'
import { rescueTargeted } from './targeted-rescues.ts'
import { rescueSite, type Site } from './rescue-site.ts'
import { rescueBacktick } from './backtick-rescue.ts'
import { rescueDirectiveSocial } from './directive-social-rescue.ts'
import { rescueBracedBoldItalic } from './bold-italic-rescue.ts'
import { rescueEscape } from './escape-rescue.ts'
import { rescueDashRun } from './dash-run-rescue.ts'
import { rescueIgnoredLine } from './ignored-line-rescue.ts'

export interface Rescued {
  output: string
  record: ReportRecord
  /** The records of the rewrites that this rescue needed. */
  also?: ReportRecord[]
}

type Rescue = (input: string, output: string, mismatch: ReportRecord) => Rescued | null

/** What the rewrite that a rescue starts from did. */
export interface RescueSource {
  records: readonly ReportRecord[]
  edits: Edit[]
  context: Context
}

/** The line of the input that holds what stands at `offset` of the output. */
export function inputLine(input: string, edits: Edit[], offset: number): number {
  return lineOf(readLines(input), offsetBefore(edits, offset))
}

/** The first rescue whose spelling keeps the 0.1 HTML. */
export function rescueMismatch(input: string, output: string, mismatch: ReportRecord, source: RescueSource,
  outputLine = 0): Rescued | null {
  const { records, edits, context } = source
  // U-430, U-431 and U-450 leave a line that only report rows cite to a person (carve#6163).
  const onLine = records.filter((record) => record.line === mismatch.line || record.line === 0)
  const rewritten = onLine.some((record) => record.class === 'rewrite' || record.class === 'escape')
  const cited = !rewritten && onLine.some((record) => record.class === 'report')
  const reported = cited || !rewritten && onLine.some((record) => record.class === 'unverified-explanation')
  let site: Site | undefined
  const near = (): Site => site ??= rescueSite(input, output, edits)
  const rescues: Rescue[] = [rescueFence, (i, o, m) => rescuePlus(i, o, m, near()), rescueQuote, rescueEmptyDefinitionItem,
    rescueDescription, rescuePercent, rescueCombinedInline, rescueHeadingBraceTag, (i, o, m) => rescueTargeted(i, o, m, near()),
    (i, o, m) => rescueMinor(i, o, m, near()), (i, o, m) => rescueBacktick(i, o, m, [], near()), rescueDirectiveSocial,
    rescueBraceOpenerTags, rescueBracedBoldItalic, ...(reported ? [] : [rescueEscape, rescueDashRun])]
  for (const rescue of rescues) {
    const rescued = rescue(input, output, mismatch)
    if (rescued !== null) return rescued
  }
  // An unverified explanation is a guess from the whole source, and this rescue passes only on the complete HTML.
  const arrows = cited ? null : rescueArrowRuns(input, output, mismatch, source)
  if (arrows !== null) return arrows
  const ignored = rescueIgnoredLine(input, output, mismatch, edits, context)
  if (ignored !== null) return ignored
  // The repairs also read the line of the output that holds the mismatch line of the input.
  return outputLine > 0 && outputLine !== mismatch.line && !reported ? rescueEscape(input, output, mismatch, outputLine) : null
}

function arrowRecord(line: number): ReportRecord {
  return recordOf('U-450', line, 'an arrow or comparison run that 0.2 reads differently is written as the characters 0.1 wrote')
}

/** The line of `input` with the text of line `line` of `output`, or the one as far from the end where none has it. */
function sameLine(input: string, output: string, line: number): number {
  const before = input.split('\n')
  const after = output.split('\n')
  const text = after[line - 1]
  let nth = after.slice(0, line).filter((other) => other === text).length
  const at = before.findIndex((other) => other === text && --nth === 0)
  return at >= 0 ? at + 1 : Math.max(1, line + before.length - after.length)
}

/** U-450 in the unused footnotes of a result that passed: its check reads HTML, which does not show them. */
export function rescueHiddenRuns(input: string, output: string): Rescued | null {
  const respelled = respellHiddenRuns(input, output)
  return respelled === null ? null
    : { output: respelled.output, record: arrowRecord(sameLine(input, output, lineOf(readLines(output), respelled.at))) }
}

/** U-450, with another rescue for what still differs then. */
function rescueArrowRuns(input: string, output: string, mismatch: ReportRecord, source: RescueSource): Rescued | null {
  const respelled = respellArrowRuns(input, output)
  if (respelled === null) return null
  const record = arrowRecord(inputLine(input, source.edits, respelled.at))
  let line: number
  try {
    const { difference } = compareHtmlExact(html01(input), html02(respelled.output, false))
    if (difference === null) return { output: respelled.output, record }
    ;({ line } = difference)
  } catch { return null }
  // The runs stand within their lines, so a line of the respelled output is that line of the output.
  const next = line === 0 ? 0 : inputLine(input, source.edits, readLines(output).starts[line - 1] ?? output.length)
  const rescued = rescueMismatch(input, respelled.output, { ...mismatch, line: next }, source)
  if (rescued === null || !keepsUnusedNotes(input, respelled.output, rescued.output)) return null
  return { ...rescued, also: [...rescued.also ?? [], record] }
}
