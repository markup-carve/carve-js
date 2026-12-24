import { expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

// C2-W-088, carve#8757: the plain fallback repairs every leaf block, title and caption that did not read back.
it.each([
  ['two items, each with its own repair', '- {*a \\</\\#x\\*}> b*}\n- {k=\\"{"}\n'],
  ['a table and its caption', '| {k=\\"{"} |\n^ {k=\\"{"}\n'],
  ['a quote and its caption', '> x\\<a:b\\>=}\n^ <\\----\n'],
  ['two lines of a line block', '::: |\n\\{=x {*\\*}*}\n<\\----\n:::\n'],
])('writes %s without a loss, and a second fmt keeps it', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})
