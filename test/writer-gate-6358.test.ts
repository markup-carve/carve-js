// carve-js#6358: the slow C2-W-088 reference of the writer gates agrees with the escapes CC-3296 pins.
import { expect, it } from 'vitest'
import { format, parse, write } from '../src/index.ts'
import { checkWriter, referenceForm } from './support/writer-checks.ts'

// C2-W-088: a caption is a leaf block, and the braced opener before a backtick is inline markup, not a line prefix,
// so the reported backtick kind escapes both backticks. C2-W-125 case five escapes the star inside the strong content.
it.each([
  ['![x](i)\n^ {*\\`a \\*a**} b\\`', '![x](i)\n^ {*\\`a \\*a**} b\\`\n'],
  ['{*\\`a \\*a**} b\\`', '{*\\`a \\*a**} b\\`\n'],
  ['> ![x](i)\n> ^ {*\\`a \\*a**} b\\`', '> ![x](i)\n> ^ {*\\`a \\*a**} b\\`\n'],
  ['![x](i)\n^ {/\\`a \\/a//} b\\`', '![x](i)\n^ {/\\`a \\/a//} b\\`\n'],
  ['![x](i)\n^ x \\`a b\\`', '![x](i)\n^ x \\`a b\\`\n'],
])('C2-W-088, C2-W-125: the gate reference gives the written form of %j', (input, expected) => {
  const tree = parse(input)
  expect(format(input)).toBe(expected)
  expect(write(tree)).toBe(expected)
  expect(referenceForm(expected, tree)).toEqual({ form: expected })
  expect(checkWriter(input)).toBeNull()
})

// C2-W-125 case five does not apply where another construct takes the opener of the missing node, and a construct only
// the verify parse reports escapes its own opener, with no kind (C2-W-088).
it.each([
  ['{//*b\\/\\**/}', '{/\\/{*b/**}/}\n'],
  ['{_/*\\#\\/\\**_}', '{_\\/{*#\\/**}_}\n'],
  ['{_\\*~\\_}=*_}', '{_\\*~\\_}=*_}\n'],
  ['{_\\*]\\_}=*_}', '{_\\*]\\_}=*_}\n'],
])('C2-W-088, C2-W-125: the gate reference gives the written form of %j', (input, expected) => {
  const tree = parse(input)
  expect(format(input)).toBe(expected)
  expect(referenceForm(expected, tree)).toEqual({ form: expected })
})

// C2-W-088: a line kind still stands at the start of a later line of a strong that spans lines in a quote.
it('C2-W-088: a container prefix inside a node that spans lines is no inline markup', () => {
  const input = '> {*a\n> \\# b*}'
  expect(checkWriter(input)).toBeNull()
})
