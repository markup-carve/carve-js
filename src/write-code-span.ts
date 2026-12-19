import { CODE_MARK, CODE_UNIT } from './write-tables.ts'
/** The lengths of backtick runs already present in a code value. */
function runLengths(value: string): number[] {
  const lengths: number[] = []
  let run = 0
  for (let at = 0; at <= value.length; at++) {
    if (at < value.length && value.charCodeAt(at) === CODE_UNIT) run++
    else {
      if (run > 0) lengths[run] = 1
      run = 0
    }
  }
  return lengths
}

/** C2-W-077: choose the shortest unused delimiter and pad backtick edges. */
export function codeSpan(value: string): string {
  const taken = runLengths(value)
  let length = 1
  while (taken[length] !== undefined) length++
  const run = CODE_MARK.repeat(length)
  const open = value.startsWith(CODE_MARK) ? ' ' : ''
  const close = value.endsWith(CODE_MARK) ? ' ' : ''
  return `${run}${open}${value}${close}${run}`
}
