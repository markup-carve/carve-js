import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format } from '../src/index.ts'

const lines = (html: string): string[] => importDocument(html, { from: 'html' }).source.split('\n')

// carve#8709: a jump over rounds of the kind rescue (C2-W-088) ends where the single rounds end.
it('keeps the first brace of a sort bare that opens between the braces of another', () => {
  const x = '{=x ', taken = '\\{=x '
  const content = `${x.repeat(6)}<sup>a</sup> ${x.repeat(3)}{^a {^a ${x.repeat(6)}z`
  expect(lines(`<p><mark>${content}</mark></p>`)[0])
    .toBe(`{=${taken.repeat(6)}{^a^} ${taken.repeat(3)}{^a \\{^a ${taken.repeat(6)}z=}`)
})

it('ends a chain of openers at a brace of a sort that no round asked for', () => {
  const html = `<blockquote><p><mark>{=x {_u {=x {^a {^a ${'{=x '.repeat(9)}z</mark></p>`
    + `<p><sup>${'{^a '.repeat(7)}{=x ${'{^a '.repeat(6)}z</sup></p></blockquote>`
  expect(lines(html)[0]).toBe(`> {=\\{=x {_u \\{=x {^a \\{^a ${'\\{=x '.repeat(9)}z=}`)
})

// carve-js#6839
it.each([
  ['[\\[x[^](u)', '[\\[x\\[^](u)'],
  ['\\![x[^](u)', '\\![x\\[^](u)'],
  ['[\\[[^](u)', '[\\[\\[^](u)'],
  ['[*x*\\[y[^](u)', '[*x*\\[y\\[^](u)'],
  ['[\\^[x[^](u)', '\\[\\^[x\\[^](u)'],
  // The kind reaches each link of the leaf block, on both sides.
  ['[\\[x](u) [y[^](u)', '[\\[x](u) [y\\[^](u)'],
  ['[y[^](u) \\![x[^](u)', '[y\\[^](u) \\![x\\[^](u)'],
])('escapes the caret label of the link in %j with its kind', (input, expected) => {
  expect(format(input)).toBe(`${expected}\n`)
  expect(format(`${expected}\n`)).toBe(`${expected}\n`)
})

it.each([
  '[x[^](u) [y[^](u)\n',
  // A pair or a closer of the content: only the reported openers take a backslash (CC-8869).
  '[\\]\\[[^](u)\n',
  '\\![\\][^](u)\n',
  '[\\[x[y]z[^](u)\n',
])('leaves the caret label bare in %j', (source) => {
  expect(format(source)).toBe(source)
})
