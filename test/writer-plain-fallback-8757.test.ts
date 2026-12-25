import { expect, it } from 'vitest'
import { type DocumentNode, format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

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

// C2-W-166: only what does not read back is escaped, so a second format finds nothing to take back.
it.each([
  ['a quote whose other paragraph splits', '> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x |\n> b]{.k}', '> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x \\|\n> b]{.k}\n'],
  ['two equal paragraphs before one that splits', '> hi!\n>\n> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x |\n> b]{.k}\n', '> hi!\n>\n> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x \\|\n> b]{.k}\n'],
  ['two paragraphs that split', '> *a\n> - c\n> d* x\\<a:b\\>=}\n>\n> [a\n> \\| x |\n> b]{.k}\n', '> *a\n> - c\n> d* x\\<a:b\\>=}\n>\n> [a\n> \\| x \\|\n> b]{.k}\n'],
  ['a reference beside another paragraph that fails', '> [<\\----][a] hi!\n>\n> <\\----\n', '> [\\<\\----][a] hi!\n>\n> \\<\\----\n'],
  ['a reference that fails alone', '[<\\----][a] hi!', '[\\<\\----][a] hi!\n'],
  ['a reference with its definition', 'q? [<\\----][a] hi!\n\n[a]: /u\n', 'q? [\\<\\----][a] hi!\n\n[a]: /u\n'],
])('keeps the text beside %s', (_name, source, expected) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.source).toBe(expected)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([
  ['a piece of a split block equals a later one', '> x\\<a:b\\>=}\n>\n> [a\n> \\| `x |\n> x\\<a:b\\>=}`]{.k}\n>\n> | z |\n>\n> x\\<a:b\\>=}`]{.k}\n'],
  ['the same quote has a caption', '> x\\<a:b\\>=}\n>\n> [a\n> \\| `x |\n> x\\<a:b\\>=}`]{.k}\n>\n> | z |\n>\n> x\\<a:b\\>=}`]{.k}\n^ cap!\n'],
  ['an equal paragraph follows the one that fails', '> {k=\\"{"}\n>\n> <\\----\n>\n> \\%%%\n>\n> <\\----\n>\n> [a\n> \\| x |\n> b]{.k}\n'],
])('loses nothing where %s', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([[0], [1]])('keeps a paragraph beside one that takes several forms as it splits, %i before it', (before) => {
  const lines = ['intro', '```', '%%%', '***'].flatMap((value) => [{ type: 'soft_break' }, { type: 'text', value }]).slice(1)
  const other = { type: 'paragraph', children: [{ type: 'text', value: 'hi!' }] }
  const children = [...Array<object>(before).fill(other), { type: 'paragraph', children: lines }, other, other]
  const tree = { type: 'document', astVersion: '3.0', srcByteLength: 0, children: [{ type: 'block_quote', children }] } as unknown as DocumentNode
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(written.source.split('hi!')).toHaveLength(before + 3)
  expect(format(written.source)).toBe(written.source)
})

it('reads a definition-like item as the text it is in a list', () => {
  const source = '- [a]: /u!\n- <\\----\n'
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(written.source).toContain('[a]: /u!')
  expect(format(written.source)).toBe(written.source)
})
