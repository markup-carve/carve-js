import { expect, it } from 'vitest'
import { importDocument, type Format } from '../src/index.ts'

function losses(input: string, from: Format = 'djot'): string[] {
  return importDocument(input, { from }).diagnostics.map(entry => `${entry.severity} ${entry.channel} ${entry.code}: ${entry.message}`)
}

const dropped = 'warning render-loss import-structure-repaired: Empty heading dropped'
const attributed = 'warning render-loss import-structure-repaired: Empty HTML h1 with attributes dropped'

it('reports each empty Djot heading that a container drops (carve#8879)', () => {
  const input = 'a\n\n- #\n- b\n\n> #\n'
  expect(importDocument(input, { from: 'djot' }).source).toBe('a\n\n- %%\n- b\n\n>\n')
  expect(losses(input)).toEqual([dropped, dropped])
})

it.each([
  ['bullet item', '- #\n', '- %%\n'],
  ['ordered item', '1. ##\n', '. %%\n'],
  ['task item', '- [ ] #\n', undefined],
  ['item with a second block', '- #\n\n  t\n', '- t\n'],
  ['nested item', '- a\n\n  - #\n', undefined],
  ['quote', '> #\n', '>\n'],
  ['item in a quote', '> - #\n', '> - %%\n'],
  ['div', '::: x\n#\n:::\n', '::: x\n\n:::\n'],
  ['description', ': t\n\n  #\n', ':: t\n: %%\n'],
  ['level six', '> ######\n', '>\n'],
  ['heading that holds only a comment', '- # {% c %}\n', '- %%\n'],
] as const)('reports an empty heading in a %s once', (_name, input, source) => {
  if (source !== undefined) expect(importDocument(input, { from: 'djot' }).source).toBe(source)
  expect(losses(input)).toEqual([dropped])
})

it('gives a heading that is reported already no second entry', () => {
  expect(losses('- {#x}\n  #\n')).toEqual([attributed])
  expect(losses('a[^1]\n\n[^1]: #\n')).toEqual([attributed])
  expect(losses('#\n')).toEqual(['warning render-loss structure-unspellable: Carve source cannot spell a heading node here'])
})

it('reports nothing where a heading has content, or where HTML has empty tags (C2-M-069)', () => {
  for (const input of ['- # a\n', '> # ![](x)\n', '- # [](u)\n', '- \\#\n', '- a\n']) expect(losses(input), input).toEqual([])
  expect(losses('<ul><li><h2></h2></li></ul><blockquote><h2></h2></blockquote>', 'html')).toEqual([])
})
