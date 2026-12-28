import { expect, it } from 'vitest'
import { importDocument, type Format } from '../src/index.ts'

function losses(input: string, from: Format): string[] {
  return importDocument(input, { from }).diagnostics
    .filter(entry => entry.channel !== 'import-assessment').map(entry => `${entry.code}: ${entry.message}`)
}

const heading = 'import-structure-repaired: Empty heading dropped'
const marker = (style: string): string => `import-element-mapped: Djot list delimiter ${style} has no counterpart in Carve`

it('reports a Djot list delimiter that Carve does not have, once per list (carve-js#6958)', () => {
  expect(importDocument('(1) x\n', { from: 'djot' }).source).toBe('. x\n')
  expect(losses('(1) x\n(2) y\n', 'djot')).toEqual([marker('(1)')])
  expect(losses('(a) x\n\n- b\n\n  (i) c\n', 'djot')).toEqual([marker('(a)'), marker('(i)')])
  expect(losses('> (1) x\n', 'djot')).toEqual([marker('(1)')])
  expect(losses('{data-delim=")"}\n(1) x\n', 'djot')).toEqual([marker('(1)')])
  expect(losses('x[^1] y[^1]\n\n[^1]: (1) a\n', 'djot')).toEqual([marker('(1)')])
  for (const input of ['1. x\n', '1) x\n', 'a) x\n', '- x\n', 'p\n(1) x\n']) expect(losses(input, 'djot'), input).toEqual([])
})

it.each(['markdown', 'gfm'] as const)('reports an empty %s heading (carve-js#6958)', from => {
  expect(importDocument('a\n\n##\n\nb\n', { from }).source).toBe('a\n\nb\n')
  for (const input of ['#\n', '#   \n', 'a\n\n##\n\nb\n', 'a\n\n## ##\n\nb\n', '- #\n- b\n', '> #\n', '1. a\n\n   ###\n']) {
    expect(losses(input, from), input).toEqual([heading])
  }
  expect(losses('#\n\n##\n', from)).toEqual([heading, heading])
  expect(losses('# a\n\n- b\n', from)).toEqual([])
})

it('reports an empty Djot heading at the root as before', () => {
  expect(losses('a\n\n#\n', 'djot')).toEqual(['structure-unspellable: Carve source cannot spell a heading node here'])
})

it('reports no empty heading of a direct HTML import (C2-M-069)', () => {
  expect(losses('<p>a</p><h2></h2>', 'html')).toEqual([])
})
