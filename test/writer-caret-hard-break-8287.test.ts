import { expect, it } from 'vitest'
import { format, lint } from '../src/index.ts'

it('escapes a text caret when only the hard break writes content after it', () => {
  for (const [prefix, continuation] of [['', ''], ['> ', '> '], ['- ', '  '], ['a\n', '']] as const) {
    for (const tail of ['', '\n', '\n' + continuation + 'b\n']) {
      const expected = prefix + '\\^ \\' + (tail || '\n')
      expect(format(prefix + '^ \\' + tail)).toBe(expected)
      expect(format(expected)).toBe(expected)
      expect(lint(expected).some(entry => entry.code === 'unattached-caption')).toBe(false)
    }
  }
})

it('keeps continuation carets bare inside an attached caption', () => {
  const source = '![x](u)\n^ abc\n  ^ \\\n'
  expect(format(source)).toBe(source)
})

it('checks heading continuations in a hard-break div', () => {
  const expected = '::: \\\n= a\n  \\^ \\\n:::\n'
  expect(format('::: \\\n= a\n  ^ \\\n:::\n')).toBe(expected)
  expect(format(expected)).toBe(expected)
})
