import { expect, it } from 'vitest'
import { format, parseWithLayout, writeWithDiagnostics } from '../public/index.ts'
import { childrenOf, ofType } from './support/nodes.ts'

it('keeps recovery choices independent of wraps in other groups', () => {
  const recovered = '| \\----> | \\*a* *a |\n'
  const wrapped = '| %% a |\n+ b |\n'
  for (const source of [recovered, recovered + '\n' + wrapped, wrapped + '\n' + recovered]) {
    expect(format(source)).toBe(source)
    expect(format(source, { normalize: true })).toBe(source)
  }
})

it('reports losses only for attributes of emitted atoms', () => {
  const source = '::: warning\n{{ a.crv }}\n\n\\---->\n:::\n'
  const { tree, layout } = parseWithLayout(source, { includes: () => ({ id: 'a.crv', text: '...\n' }) })
  const include = ofType(childrenOf(tree.children[0])[0], 'include')
  ofType(childrenOf(childrenOf(include)[0])[0], 'smart_punctuation').lang = 'de'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source, diagnostics: [] })
})

it.each(['~', '!', '<i>'])('skips expanded %j while locating the escapes of a later sibling', text => {
  const input = '::: warning\n{{ a.crv }}\n\n\\---->\n\n~~x~~\n:::\n'
  const { tree, layout } = parseWithLayout(input, { includes: () => ({ id: 'a.crv', text }) })
  const source = input.replace('~~x~~', '\\~\\~x~~')
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source, diagnostics: [] })
  expect(format(source)).toBe(source)
})
