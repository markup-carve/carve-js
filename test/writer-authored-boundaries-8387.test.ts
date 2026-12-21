import { expect, it } from 'vitest'
import { format, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../public/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { ofType } from './support/nodes.ts'

function expectPlannedLoss(source: string): void {
  const { tree, layout } = parseWithLayout(source)
  const { output, stats } = writeTreeWithStats(tree, { layout }, 'plan', false)
  expect(stats).toMatchObject({ planned: 1, repaired: 0, parses: 0 })
  expect(output.diagnostics.map(({ code }) => code)).toEqual(['field-unspellable'])
}

it.each(['> ', '- ', '> - ', '- > > '])('plans a lone CR below %j without parsing again', prefix => {
  expectPlannedLoss(prefix + 'x\r \n')
})

it.each(['x\r \r\n', 'x\r\t \r\n', '> x\r \r\n'])('recognizes the CRLF terminator in %j', source => {
  expectPlannedLoss(source)
})

it('verifies the whole group when the last inline has no position', () => {
  const source = '::a[\\---->]\n'
  const { tree, layout } = parseWithLayout(source)
  const label = ofType(tree.children[0], 'leaf_extension')
  delete ofType(label.children[1], 'smart_punctuation').pos
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toEqual([])
})

it('preserves U+FEFF at the start of an authored title alongside a body edit', () => {
  const source = '::: warning "\uFEFF\\---->"\nold\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  ofType(ofType(host.children[0], 'paragraph').children[0], 'text').value = 'new'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source.replace('old', 'new'))
  expect(result.diagnostics).toEqual([])
})

it('trims a restored line comment before a bare hard break', () => {
  const source = '::: \\\n|a|\n^ \\----> %% x\\   \n  b\n:::\n'
  const expected = '::: \\\n| a |\n^ \\----> %% x\\\n  b\n:::\n'
  expect(format(source)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
  expect(format(expected)).toBe(expected)
})

it('keeps canonical siblings when the title has no start position', () => {
  const source = '::: warning "\\---->"\n|a|\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  delete ofType(host.title?.[0], 'text').pos
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source.replace('|a|', '| a |'))
  expect(result.diagnostics).toEqual([])
})

it('trims a snippet comment when the value has no start position', () => {
  const source = '{$a}: \\----> %% x\\   \n'
  const { tree, layout } = parseWithLayout(source)
  const snippet = ofType(tree.children[0], 'snippet_definition')
  delete ofType(snippet.children[0], 'text').pos
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('{$a}: \\----> %% x\\\n')
  expect(result.diagnostics).toEqual([])
})

it('uses recovered title positions without reverting a body edit', () => {
  const source = '::: warning "\\---->"\nold\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  delete ofType(host.title?.[0], 'text').pos
  ofType(ofType(host.children[0], 'paragraph').children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: source.replace('old', 'new'), diagnostics: [] })
})

it('recovers the terminal break position without copying trailing spaces', () => {
  const source = '|a|\n^ \\---->\\   \n'
  const { tree, layout } = parseWithLayout(source)
  const caption = ofType(tree.children[0], 'table').caption
  const paragraph = ofType(caption?.children[0], 'paragraph')
  delete ofType(paragraph.children.at(-1), 'hard_break').pos
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '| a |\n^ \\---->\\\n', diagnostics: [] })
})

it('borrows title positions even when a sibling with a terminal CR has been replaced', () => {
  const { tree, layout } = parseWithLayout('::: warning "\\---->"\nold\r \n:::\n')
  const host = ofType(tree.children[0], 'admonition')
  delete ofType(host.title?.[0], 'text').pos
  ofType(ofType(host.children[0], 'paragraph').children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '::: warning "\\---->"\nnew\n:::\n', diagnostics: [] })
})

it.each([
  '::: warning "\\---->"\na ~~c~~ b\n:::\n',
  '::: warning "\\----> ~~c~~"\na ~~c~~ b\n:::\n',
  '| a |\n^ \\----> a ~~c~~ b\n',
])('places lint escapes in and beside a recovered slot in %j', source => {
  const expected = source.replaceAll('~~c~~', '\\~\\~c~~')
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})
