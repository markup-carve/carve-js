import { expect, it } from 'vitest'
import { withSnippetLimits } from '../../src/harness-limits.ts'
import { importDocument } from '../src/index.ts'

type Result = ReturnType<typeof importDocument>
const stanza = (html: string): string => `<div class="line-block" data-carve-line-block=""><p>${html}</p></div>`
const read = (html: string, derivedTextBytes?: number): Result =>
  withSnippetLimits(derivedTextBytes === undefined ? undefined : { derivedTextBytes }, () => importDocument(stanza(html), { from: 'html' }))
const codes = (result: Result): string[] => result.diagnostics.map(entry => entry.code)
const REPAIRED = ['import-structure-repaired']

// A copy of `<em title="T">` costs 32 + 8 (`emphasis`) + 5 (`title`) + 1 = 46 bytes; the first one written is free.
it.each([
  [92, '/a/{title=T}\n/b/{title=T}\n/c/{title=T}', []],
  [91, '/a/{title=T}\n/b/{title=T}\nc', REPAIRED],
  [46, '/a/{title=T}\n/b/{title=T}\nc', REPAIRED],
  [45, '/a/{title=T}\nb\nc', REPAIRED],
  [0, '/a/{title=T}\nb\nc', REPAIRED],
])('C2-M-119: a budget of %i bytes', (budget, body, expected) => {
  for (const id of ['', ' id="long-identifier"']) {
    const result = read(`<em${id} title="T">a\nb<br>c</em>`, budget)
    expect(result.source).toBe(`::: |\n${body.replace('{', id === '' ? '{' : '{#long-identifier ')}\n:::\n`)
    expect(codes(result)).toEqual(expected)
  }
})

it.each([
  ['an inner element draws before the outer one', '<em><strong>a\nb</strong></em>', 40, '/*a*/\n*b*'],
  ['a later copy that fits is made', '<em title="long">a\nb</em>\n<em>c\nd</em>', 40, '/a/{title=long}\nb\n/c/\n/d/'],
  ['a link past the budget is its text', '<a href="/u">a\nb <em>c</em></a>', 0, '[a](/u)\nb /c/'],
])('C2-M-119: %s', (_, html, budget, body) => {
  const result = read(html, budget)
  expect(result.source).toBe(`::: |\n${body}\n:::\n`)
  expect(codes(result)).toEqual(REPAIRED)
})

it('C2-M-119: the stanzas of an import share one budget, which reports once', () => {
  const html = `${stanza('<em>a\nb</em>')}${stanza('<em>c\nd\ne</em>')}`
  const result = withSnippetLimits({ derivedTextBytes: 40 }, () => importDocument(html, { from: 'html' }))
  expect(result.source).toBe('::: |\n/a/\n/b/\n:::\n\n::: |\n/c/\nd\ne\n:::\n')
  expect(codes(result)).toEqual(REPAIRED)
})

it('C2-M-119: a copy that is not made does not count against maxNodes', () => {
  const html = stanza(`<em>${'a\n'.repeat(50)}b</em>`)
  expect(() => withSnippetLimits({ derivedTextBytes: 0 }, () => importDocument(html, { from: 'html', maxNodes: 20 }))).not.toThrow()
})

it('bounds the output of a long attribute over many lines', () => {
  const lines = `${'a\n'.repeat(4000)}b`
  for (const open of [`em title="${'x'.repeat(8000)}"`, `a href="/${'x'.repeat(8000)}"`]) {
    const result = read(`<${open}>${lines}</${open.split(' ')[0]!}>`)
    expect(result.source.length).toBeLessThan(1_100_000)
    expect(codes(result)).toEqual(REPAIRED)
  }
})

it('reads the budget from the imported text of another format', () => {
  const source = '{data-carve-line-block=""}\n::: line-block\n_a\nb_\n:::\n'
  expect(importDocument(source, { from: 'djot' }).source).toBe('::: |\n/a/\n/b/\n:::\n')
  expect(withSnippetLimits({ derivedTextBytes: 39 }, () => importDocument(source, { from: 'djot' })).source).toBe('::: |\n/a/\nb\n:::\n')
})
