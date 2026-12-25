import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

it.each([
  '{_#t\\-_}',
  '{_#t\\._}',
  '{_#t.\\-_}',
  '{_#t-\\-_}',
  '{_@a.b-\\._}',
  '{/#tag --------\\-/} q',
  '{/#tag ----\\-/} q',
  'x ---------\\-a!',
  'x -----------\\-',
  'x --------\\-a-------\\-!',
  '> {_word @user\\-_}',
  '| {_#tag\\._} |',
])('keeps the text boundary in %s (C2-W-125)', (line) => {
  const source = line + '\n'
  const tree = parse(source)
  const written = write(tree)
  expect(written).toEqual(writtenAs(source))
  expect(treesEqual(parse(written), tree)).toBe(true)
  expect(format(source)).toBe(source)
})

it('lets the second-hyphen escape break a name before the closer', () => {
  expect(write(parse('{_#t-\\--_}\n'))).toEqual(writtenAs('{_#t-\\--_}\n'))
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

it('repairs a second run with more than one text hyphen', () => {
  const tree = parse('x --------\\-a--------------\\-- *z*\n')
  const written = write(tree)
  expect(written).toBe('x --------\\-a--------------\\-\\- *z*\n')
  expect(treesEqual(parse(written), tree)).toBe(true)
})

it.each([2, 6, 12])('keeps bare emphasis when %i hyphens leave no missing dash', (count) => {
  const body = '#t ' + '-'.repeat(count) + '\\-'
  expect(write(parse('{/' + body + '/} q\n'))).toBe('/' + body + '/ q\n')
})
