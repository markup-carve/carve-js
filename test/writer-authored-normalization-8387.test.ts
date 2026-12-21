import { expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../public/index.ts'

it.each([
  ['| \\*a* |\n+ *a |\n', '| \\*a* \\*a |\n'],
  ['| \\*a* *a |\n', '| \\*a* \\*a |\n'],
  ['| |\n| ^ |\n+ x |\n| a |\n+ y |\n', '| x |\n| ^ |\n| a y |\n'],
])('uses ordinary opener and span choices after joining %j', (row, joined) => {
  const required = '| %% a |\n+ b |\n'
  const expected = required + joined
  expect(formatWithDiagnostics(required + row, { normalize: true })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected)).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(treesEqual(parse(required + row), parse(expected))).toBe(true)
})

it.each([
  ['|a|\n^ \\----> *foo\n  | abc*\n', '| a |\n^ \\----> *foo\n  \\| abc*\n'],
  ['\\----> /u\n[here](/u)\n', '\\----> \\/u\n[here](/u)\n'],
  ['\\----> *u\n`*`\n', '\\----> \\*u\n`*`\n'],
])('honors local lint requests in multiline text in %j', (input, expected) => {
  const { tree, layout } = parseWithLayout(input, { positions: false })
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), tree)).toBe(true)
})

it('keeps canonical opener escapes beside a recovered multiline arrow cell', () => {
  const expected = '| \\----> /a |\n+ b/ |\n| \\*a* \\*a |\n'
  expect(format(expected)).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
})
