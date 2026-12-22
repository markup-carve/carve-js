import { expect, it } from 'vitest'
import { format, parseWithLayout, writeWithDiagnostics } from '../public/index.ts'

it.each([
  ['| \\*a* \\*a |\n+ %% a |\n', '| \\*a* \\*a |\n+ %% a |\n'],
  ['| %% a |\n+ b |\n| [\\~\\~x~~]{} |\n+ a |\n', '| %% a |\n+ b |\n| [\\~\\~x~~]{} a |\n'],
  ['| <i> | < |\n+ a | a |\n+ %% x | |\n', '| \\<i> | < |\n+ a | a |\n+ %% x | |\n'],
])('uses ordinary escapes when only the row layout is recovered in %j', (input, expected) => {
  expect(format(input, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
})

it('rejects stale rows from a deleted table above a moved admonition', () => {
  const source = '::: warning\n| \\====> /a0 |\n+ b/ |\n:::\n'
  const { tree, layout } = parseWithLayout('| π |\n+ xx |\n\n' + source, { positions: false })
  tree.children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source, diagnostics: [] })
})
