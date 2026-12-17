import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  '{_#t\\-_}',
  '{_#t\\._}',
  '{_#t.\\-_}',
  '{_#t-\\-_}',
  '{_@a.b-\\._}',
  '{/#tag --------\\-/} q',
  '> {_word @user\\-_}',
  '| {_#tag\\._} |',
])('keeps the text boundary in %s (C2-W-125)', (line) => {
  const source = line + '\n'
  const tree = parse(source)
  const written = write(tree)
  expect(written).toBe(source)
  expect(treesEqual(parse(written), tree)).toBe(true)
  expect(format(source)).toBe(source)
})
