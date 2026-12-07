// carve-js#6360: the slow C2-W-088 reference of the writer gates takes the reported-openers-only candidate after a
// failed bulk verify, as the formatter does.
import { expect, it } from 'vitest'
import { format, parse } from '../src/index.ts'
import { checkWriter, referenceForm } from './support/writer-checks.ts'

// C2-W-088: the bulk candidate still forms a code span from the second tick of the first run and loses the link, so
// the candidate rebuilt from bare text with the openers of the bare and the failed verify parse is the form.
// C2-B-118: a line-start backtick run whose line holds a later backtick opens no fence, so it is an inline opener.
it.each([
  ['z ```a[\\`\\`a]()a`` *b*', 'z `\\``a[\\``a]()a`` *b*\n'],
  ['z ```a[\\`\\`a]()a``', 'z `\\``a[\\``a]()a``\n'],
  ['x *y* ```a[\\`\\`a](u)a`` b', 'x *y* `\\``a[\\``a](u)a`` b\n'],
  ['```a[\\`\\`a]()a`` *b*', '`\\``a[\\``a]()a`` *b*\n'],
  ['- ```a[\\`\\`a]()a`` *b*', '- `\\``a[\\``a]()a`` *b*\n'],
  ['> ```a[\\`\\`a]()a`` *b*', '> `\\``a[\\``a]()a`` *b*\n'],
  ['a\n```a[\\`\\`a]()a``', 'a\n`\\``a[\\``a]()a``\n'],
  ['````a[\\`\\`\\`a]()a``` *b*', '`\\```a[\\```a]()a``` *b*\n'],
])('C2-W-088, C2-B-118: the gate reference gives the written form of %j', (input, expected) => {
  const tree = parse(input)
  expect(format(input)).toBe(expected)
  expect(referenceForm(expected, tree)).toEqual({ form: expected })
  expect(checkWriter(input)).toBeNull()
})
