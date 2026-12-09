import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const cell = '/children/0/children/0/children/0/children/0'
const losses = (input: string): [string, string | undefined][] =>
  importDocument(input, { from: 'bbcode' }).diagnostics.map(entry => [entry.code, entry.path])

it('keeps a block tag in a cell as a block and reports what the pipe table cannot spell (carve#7853)', () => {
  const imported = importDocument('[table][tr][td][quote]x[/quote][/td][/tr][/table]', { from: 'bbcode' })
  expect(imported.source).toBe('| x |\n')
  expect(JSON.stringify(imported.tree)).toContain('"type":"block_quote"')
  expect(imported.diagnostics.map(entry => [entry.code, entry.path])).toEqual([
    ['structure-unspellable', cell],
    ['structure-unspellable', `${cell}/children/0/children/0`],
  ])
})

it('separates the former blocks of a cell instead of joining their words (carve#7853, C2-W-012)', () => {
  expect(importDocument('[table][tr][td][list][*]a[*]b[/list][/td][/tr][/table]', { from: 'bbcode' }).source).toBe('| a b |\n')
  expect(importDocument('[table][tr][td]a[list][*]b[/list]c[/td][/tr][/table]', { from: 'bbcode' }).source).toBe('| a b c |\n')
})

it('reports a block in a header cell and in a code cell (carve#7853)', () => {
  expect(losses('[table][tr][th][code]x[/code][/th][/tr][/table]')).toEqual([['structure-unspellable', cell]])
  expect(losses('[table][tr][td][code]x[/code][/td][/tr][/table]')).toEqual([['structure-unspellable', cell]])
})

it('refuses a cell block under strictLosses (carve#7853)', () => {
  expect(() => importDocument('[table][tr][td][quote]x[/quote][/td][/tr][/table]', { from: 'bbcode', strictLosses: true }))
    .toThrow()
})

it('leaves an inline-only cell a cell paragraph with no loss (carve#7853)', () => {
  expect(losses('[table][tr][td][b]x[/b] y[/td][/tr][/table]')).toEqual([])
  expect(losses('[table][tr][td]a\n\nb[/td][/tr][/table]')).toEqual([])
})

it('keeps an empty cell paragraph when the cell blocks make no node (carve#7853)', () => {
  for (const block of ['[list][/list]', '[table][/table]', ' [list][/list] ']) {
    const imported = importDocument(`[table][tr][td]${block}[/td][/tr][/table]`, { from: 'bbcode' })
    expect(imported.source).toBe('| |\n')
    expect(imported.diagnostics).toEqual([])
  }
})
