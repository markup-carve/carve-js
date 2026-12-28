// C2-W-117: a raw block whose format opens no raw fence is written as text. Nothing in it may open a fence, a code span or
// a comment: that would take in the text or the blocks behind it.
import { isAsciiLetter } from './unicode.ts'
import { CODE_MARK, ESCAPE_MARK } from './write-tables.ts'

/** C2-B-116, C2-B-118: whether a fence with `format` opens a raw block, if only of the first word of the format. */
export function opensRaw(format: string): boolean {
  const [first = ''] = format.split('\n', 1)
  return isAsciiLetter(first.charCodeAt(0)) && !first.includes(CODE_MARK)
}

/**
 * What takes a backslash: a run of backticks, a comment in braces, a line comment or a comment fence, and a div fence.
 * Without the lookbehind, the search starts again at each backslash of a run and takes quadratic time.
 */
const OPENERS = /(?<!\\)(\\*)(`+|\{%)|((?:^|[ \t])%{2})|(^[ \t]*:{3})/gmu

function isEscaped(slashes: string): boolean {
  return slashes.length % 2 === 1
}

/**
 * The backslash at the first backtick leaves the others as a run, which opens a code span where the text holds another
 * run of their length. Then each backtick takes one.
 */
function escapedRun(run: string, slashes: string, isPaired: boolean): string {
  const first = isEscaped(slashes) ? '' : ESCAPE_MARK
  return first + (isPaired ? [...run].join(ESCAPE_MARK) : run)
}

/** The lines of `source` with a backslash at each opener. */
export function rawTextLines(source: string): string[] {
  const lengths = new Set((source.match(/`+/gu) ?? []).map((run) => run.length))
  // A run that is escaped throughout reads as runs of one.
  if ([...lengths].some((length) => lengths.has(length - 1))) lengths.add(1)
  const escaped = source.replaceAll(OPENERS, (_, slashes: string = '', run?: string, comment?: string, div?: string) => {
    if (run?.startsWith(CODE_MARK) === true) return slashes + escapedRun(run, slashes, lengths.has(run.length - 1))
    if (run !== undefined) return slashes + (isEscaped(slashes) ? '' : ESCAPE_MARK) + run
    return (comment ?? div ?? '').replace(/[%:]/u, `${ESCAPE_MARK}$&`)
  })
  return escaped.split('\n')
}
