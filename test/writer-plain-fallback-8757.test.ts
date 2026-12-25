import { expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

// C2-W-088, carve#8757: the plain fallback repairs every leaf block, title and caption that did not read back.
it.each([
  ['two items, each with its own repair', '- {*a \\</\\#x\\*}> b*}\n- {k=\\"{"}\n'],
  ['a table and its caption', '| {k=\\"{"} |\n^ {k=\\"{"}\n'],
  ['a quote and its caption', '> x\\<a:b\\>=}\n^ <\\----\n'],
  ['an image caption beside another item', '- ![x](i)\n  ^ {k=\\"{"}\n- <\\----\n'],
  ['two lines of a line block', '::: |\n\\{=x {*\\*}*}\n<\\----\n:::\n'],
])('writes %s without a loss, and a second fmt keeps it', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([
  ['a heading whose span goes on', '== [a\n   \\| x |\n   b]{.k}\n'],
  ['a heading with two such lines', '== [a\n   # h\n   \\| x |\n   1. r\n   \\| x |]{.k}\n'],
  ['a term', ':: [a\n   \\| x |\n   b]{.k}\n: d\n'],
  ['a paragraph', '[a\n\\| x |\nb]{.k}\n'],
])('keeps the authored source of %s', (_name, source) => {
  expect(format(source)).toBe(source)
})

// C2-W-117: a lost CR does not make the text of a leaf block, title or caption a failed one.
it.each([
  '> <\\----\n^ hello!\r', '> <\\----\r\n^ hello!\r', '- <\\----\n- hello!\r', '- <\\----\n- == hello!\r', '- <\\----\n- a\n\n  hello!\r',
])('keeps a text that lost only its CR in %j', (source) => {
  const tree = parse(source)
  expect(JSON.stringify(tree)).toContain('hello!\\r')
  const written = writeWithDiagnostics(tree).source
  expect(written).toContain('hello!')
  // The CR is part of the line ending now (C2-B-010).
  expect(format(written)).toBe(written.replaceAll('\r\n', '\n'))
})
