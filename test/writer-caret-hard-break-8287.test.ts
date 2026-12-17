import { expect, it } from 'vitest'
import { format, lint, write } from '../src/index.ts'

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

it('reads adjacent text as one run before a hard break', () => {
  const source = write({
    type: 'document', astVersion: '3.0', children: [{
      type: 'div', attrs: { classes: ['hardbreaks'] }, children: [{
        type: 'paragraph', children: [
          { type: 'text', value: '^' }, { type: 'text', value: ' ' }, { type: 'hard_break' }, { type: 'text', value: 'b' },
        ],
      }],
    }],
  })
  expect(source).toBe('::: \\\n\\^ \\\nb\n:::\n')
  expect(format(source)).toBe(source)
})

it.each([true, false])('escapes only reused continuation text (null prototype %s)', nullPrototype => {
  const text = { type: 'text', value: '^ x' } as const
  if (nullPrototype) Object.setPrototypeOf(text, null)
  const source = write({
    type: 'document', astVersion: '3.0', children: [
      { type: 'heading', level: 1, children: [text, { type: 'soft_break' }, text] },
    ],
  })
  expect(source).toBe('= ^ x\n  \\^ x\n')
  expect(format(source)).toBe(source)
})
