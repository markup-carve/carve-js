import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, parseWithLayout, treesEqual, write } from '../public/index.ts'

describe('C2-W-088: restore authored inline content in source order (carve#8387)', () => {
  it.each([
    '::: warning "\\---->"\nx\n:::\n',
    '::: aside "\\====>"\nx\n:::\n',
    '::a[\\---->]\n',
    '::: |\n\\---->\n:::\n',
    '{$a}: \\---->\n',
    '> ::: |\n> x\n> \\====>\n> :::\n',
    '::: warning "\\---->"\n\\====>\n:::\n',
    '::: |\n\\---->\n\\====>\n:::\n',
  ])('restores %j without losing a node', source => {
    const { tree, layout } = parseWithLayout(source)
    for (const normalize of [false, true]) {
      const result = formatWithDiagnostics(source, { normalize })
      expect(result.diagnostics).toEqual([])
      expect(result.source).toBe(source)
      expect(treesEqual(parse(result.source), tree)).toBe(true)
      expect(format(result.source, { normalize })).toBe(result.source)
    }
    expect(write(tree, { layout })).toBe(source)
  })

  it('keeps canonical body spacing when only the title needs its source', () => {
    expect(format('::: warning "\\---->"\r\n|a|\r\n:::\r\n')).toBe('::: warning "\\---->"\n| a |\n:::\n')
  })
})

it('keeps canonical siblings when the failing leaves exceed the individual trial limit', () => {
  const stanza = '::: |\n' + '\\---->\n'.repeat(33) + ':::\n'
  const source = ':::: warning\n|a|\n\n' + stanza + '::::\n'
  expect(format(source)).toBe(source.replace('|a|', '| a |'))
})
