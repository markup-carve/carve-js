import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

// carve#6800: past the C2-I-118 cap a text `[` in link text whose bare form reads back takes no backslash (C2-W-088).
it.each([98, 99, 100, 101])('writes a refused bracket in link text bare behind %i lines', (lines) => {
  const input = '[a *[a](u)*[x]: /u\n'.repeat(lines) + '[a *[a](u)*\n'
  // At 98 lines the slash is unclosed in each exposed run, while the brackets stay bare (carve#8355).
  const expected = lines === 98 ? input.replaceAll(': /u', ': \\/u') : input
  expect(format(input)).toBe(expected)
})
