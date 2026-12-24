// C2-H-221: the runs of one character class that a text diff compares.
import { DIFF_PUNCTUATION_RANGES } from './diff-punctuation.ts'
import { inRanges, isLetter, isMark, isNumber } from './unicode.ts'

function characterClass(char: string): number {
  const code = char.codePointAt(0)!
  if (isLetter(code) || isNumber(code) || isMark(code)) return 0
  if (/\p{White_Space}/u.test(char)) return 1
  if (inRanges(DIFF_PUNCTUATION_RANGES, code)) return 2
  return 3
}

export function tokens(text: string): string[] {
  const result: string[] = []
  let last = -1
  for (const char of text) {
    const kind = characterClass(char)
    if (kind === last) result[result.length - 1] += char
    else result.push(char)
    last = kind
  }
  return result
}
