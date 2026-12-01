import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it.each([
  ['word\n{}\nnext\n', 'word\nnext\n', 'Djot extra soft break removed'],
  ['Hello. {}\nnext\n', 'Hello.\nnext\n', 'Djot plain space before a soft break removed'],
  ['{}{}\nnext\n', 'next\n', 'Djot leading soft break removed'],
  ['word\n{}\n', 'word\n', 'Djot trailing soft break removed'],
  ['- word\n  {.x}\n  next\n', '- word\n  next\n', 'Djot extra soft break removed'],
  ['word \nnext\n', 'word\nnext\n', 'Djot plain space before a soft break removed'],
  ['word \rnext\r', 'word\nnext\n', 'Djot plain space before a soft break removed'],
])('reports Djot whitespace that native source cannot spell (carve#7228): %s', (input, source, message) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(result.diagnostics.filter(entry => entry.code === 'import-whitespace-normalized'))
    .toMatchObject([{ channel: 'render-loss', severity: 'hint', foreignType: 'djot', message }])
})

it('keeps an ordinary Djot soft break without a loss report', () => {
  expect(importDocument('word\nnext\n', { from: 'djot' }).diagnostics).toEqual([])
})

it('keeps the ticket paragraph tree and nearest HTML', () => {
  const result = importDocument('word\n{}\nnext\n', { from: 'djot' })
  expect(result.document.children[0]).toEqual({ type: 'paragraph', children: [
    { type: 'text', value: 'word' }, { type: 'soft_break' }, { type: 'text', value: 'next' },
  ] })
  expect(render(result.source)).toBe('<p>word\nnext</p>')
})

it.each([false, true])('reports a detached note break once with constructs=%s', constructs => {
  const result = importDocument('[^a]: word\n  {}\n  next\n\nref[^a]\n', { from: 'djot', constructs })
  expect(result.source).toBe('[^a]: word\n  next\n\nref[^a]\n')
  expect(result.diagnostics.filter(entry => entry.code === 'import-whitespace-normalized'))
    .toMatchObject([{ message: 'Djot extra soft break removed' }])
})

it.each(['[\nnext](x){.a}\n', '[word\n](x){.a}\n'])(
  'does not report a preserved soft break at a link-label edge: %s', input => {
    const result = importDocument(input, { from: 'djot', strictLosses: true })
    expect(result.source).toBe(input)
    expect(result.diagnostics).toEqual([])
  },
)

it.each([
  ['*a\n{}\nb*\n', '*a\nb*\n', 'Djot extra soft break removed'],
  ['[a\n{}\nb](x){.a}\n', '[a\nb](x){.a}\n', 'Djot extra soft break removed'],
  ['[a \nb](x){.a}\n', '[a\nb](x){.a}\n', 'Djot plain space before a soft break removed'],
])('reports whitespace lost inside inline markup: %s', (input, source, message) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(result.diagnostics.filter(entry => entry.code === 'import-whitespace-normalized'))
    .toMatchObject([{ message, severity: 'hint', channel: 'render-loss' }])
})

it.each([
  ['| a |\n|---|\n^ {}\nnext\n', '|= a |\n^ next\n', 'Djot leading soft break removed'],
  ['| a |\n|---|\n^ cap\n{}\n', '|= a |\n^ cap\n', 'Djot trailing soft break removed'],
])('reports a lost edge break in a Djot table caption: %s', (input, source, message) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(result.diagnostics.filter(entry => entry.code === 'import-whitespace-normalized'))
    .toMatchObject([{ message, severity: 'hint', channel: 'render-loss' }])
})
