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
