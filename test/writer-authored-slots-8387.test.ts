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

it('restores a wide row while keeping canonical cell spacing', () => {
  const source = '|\\---->'.repeat(40) + '|\n'
  expect(format(source)).toBe('| \\----> '.repeat(40) + '|\n')
})

it('keeps the original field loss when a stanza line has no usable source', () => {
  const source = '::: |\n' + 'abc\n'.repeat(80) + 'x\r \n:::\n'
  const result = formatWithDiagnostics(source)
  expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/children/80/children/0/value'],
  ])
})

it('reaches later repairs after a long run of unchanged leaves', () => {
  const source = '::: warning\n|a|\n\n\\---->\n\n' + 'ok\n\n'.repeat(32) + '``}\\`*`\\{%{*%}\n:::\n'
  expect(format(source)).toBe(source.replace('|a|', '| a |'))
})

it('does not use a disjoint cell range as one piece of authored text', () => {
  const source = '|\\---->'.repeat(40) + '|\n+' + ' *x* |'.repeat(40) + '\n'
  const result = formatWithDiagnostics(source)
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), parse(source))).toBe(true)
  expect(format(result.source)).toBe(result.source)
})

it('uses a contiguous continuation cell without losing verbatim spaces in a sibling', () => {
  const block = '\n```\nx \n```\n:::\n'
  const source = '::: warning\n|x|\n+ |\\---->|\n\n' + block
  for (const normalize of [false, true]) {
    const expected = '::: warning\n| x | \\----> |\n' + (normalize ? '' : '+ | |\n') + block
    expect(format(source, { normalize })).toBe(expected)
    expect(format(expected, { normalize })).toBe(expected)
  }
})

it('leaves later attribute spacing canonical after skipping unchanged leaves', () => {
  const source = '::: warning\n|a|\n\n\\---->\n\n' + 'ok\n\n'.repeat(32) + '``}\\`*`\\{%{*%}\n\n*foo*{.a   .b}\n:::\n'
  expect(format(source)).toBe(source.replace('|a|', '| a |').replace('.a   .b', '.a .b'))
})
