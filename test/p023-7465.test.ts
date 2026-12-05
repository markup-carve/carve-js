import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('C2-W-003: a header cell holding only a hard break formats in one pass', () => {
  for (const header of ['=', '']) {
    const source = `|${header} | < a | < |\n+ \\ | | c |\n`
    const once = format(source)
    expect(format(once)).toBe(once)
    if (header === '=') expect(once).toBe('|= \\  | < a | < |\n+ | | c |\n')
  }
})
