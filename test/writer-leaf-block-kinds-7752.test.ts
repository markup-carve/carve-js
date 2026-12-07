import { expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

// carve#7752: C2-W-088 reports the unheld code span in every leaf block, so each backtick run takes a backslash.
const RULED = '[\\`a]()a\\` *b*'

it.each([
  ['paragraph', `${RULED}\n`],
  ['heading', `intro\n\n= ${RULED}\n`],
  ['level-two heading', `== ${RULED}\n`],
  ['heading in a quote', `> = ${RULED}\n`],
  ['heading in a list item', `- = ${RULED}\n`],
  ['term', `:: ${RULED}\n: d\n`],
  ['table cell', `| ${RULED} | x |\n`],
  ['header cell', `|= ${RULED} |= x |\n| y | z |\n`],
  ['caption', `| a |\n^ ${RULED}\n`],
  ['line block', `::: |\n${RULED}\n:::\n`],
  ['footnote', `x[^n]\n\n[^n]: ${RULED}\n`],
])('a %s keeps both backslashes', (_, expected) => {
  const bare = expected.replace('a\\` *b*', 'a` *b*')
  expect(format(bare)).toBe(expected)
  expect(format(expected)).toBe(expected)
  // Written from the parsed tree, without the authored source to fall back on.
  const written = writeWithDiagnostics(parse(bare))
  expect(written.diagnostics).toEqual([])
  expect(written.source).toBe(expected)
  expect(treesEqual(parse(written.source), parse(bare))).toBe(true)
})

// A caption reference takes its verbatim text after the rounds (C2-W-075), as a paragraph reference does.
it.each([
  ['[\\`a][r] a`\n', '[\\`a][r] a\\`\n'],
  ['| a |\n^ [\\`a][r] a`\n', '| a |\n^ [\\`a][r] a\\`\n'],
])('%j is formatted %j', (source, expected) => {
  expect(format(source)).toBe(expected)
  expect(writeWithDiagnostics(parse(source)).source).toBe(expected)
})
