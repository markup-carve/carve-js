import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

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
