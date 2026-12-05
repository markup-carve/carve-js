import { expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual, write, writeWithDiagnostics } from '../src/index.ts'

it('C2-W-091: a parsed text quote inside an attribute shape can be written', () => {
  for (const input of [
    '{k=\\"{"}', '{key=\\"{"}', '{_k=\\"{"}', '{ k=\\"{"}',
    'x {k=\\"{"}', '{k=\\"{"} x', '{k=\\"{" }', '{k=\\"{" x}', '{k=\\"{"\t}', '{k=\\"{"} {q=\\"{"}',
    '> {k=\\"{"}', '- {k=\\"{"}', ':: t\n: {k=\\"{"}',
  ]) {
    const tree = parse(input)
    const written = writeWithDiagnostics(tree)
    expect(written.source, input).toBe(`${input}\n`)
    expect(written.diagnostics, input).toEqual([])
    expect(write(tree), input).toBe(written.source)
    expect(treesEqual(parse(written.source), tree), input).toBe(true)
    expect(formatWithDiagnostics(input).source, input).toBe(written.source)
  }
})

it('keeps an unrelated unspellable field report beside the quote', () => {
  const tree = parse('{k=\\"{"}')
  const paragraph = tree.children[0]
  if (paragraph?.type !== 'paragraph' || paragraph.children[1]?.type !== 'smart_punctuation') throw new Error('test shape')
  paragraph.children[1].attrs = { keyValues: [['x', 'y']] }
  expect(writeWithDiagnostics(tree).diagnostics.map((entry) => [entry.code, entry.path]))
    .toContainEqual(['field-unspellable', '/children/0/children/1/attrs'])
})
