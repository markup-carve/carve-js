import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  '{_#t\\-_}',
  '{_#t\\._}',
  '{_#t.\\-_}',
  '{_#t-\\-_}',
  '{_@a.b-\\._}',
  '{/#tag --------\\-/} q',
  '{/#tag ----\\-/} q',
  'x ---------\\-a!',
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

it('lets the second-hyphen escape break a name before the closer', () => {
  expect(write(parse('{_#t-\\--_}\n'))).toBe('{_#t-\\--_}\n')
})

it('counts dash positions when the tree reuses a node', () => {
  const tree = parse('x --------\\-y\n')
  const paragraph = tree.children[0]
  if (paragraph?.type !== 'paragraph') throw new Error('expected a paragraph')
  const dash = paragraph.children[1]
  if (dash?.type !== 'smart_punctuation') throw new Error('expected a dash')
  paragraph.children.fill(dash, 1, 5)
  expect(write(tree)).toBe('x --------\\-y\n')
})
