import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

const lines = (html: string): string[] => importDocument(html, { from: 'html' }).source.split('\n')

// carve#8709: a jump over rounds of the kind rescue (C2-W-088) ends where the single rounds end.
it('keeps the first brace of a sort bare that opens between the braces of another', () => {
  const x = '{=x ', taken = '\\{=x '
  const content = `${x.repeat(6)}<sup>a</sup> ${x.repeat(3)}{^a {^a ${x.repeat(6)}z`
  expect(lines(`<p><mark>${content}</mark></p>`)[0])
    .toEqual(writtenAs(`{=${taken.repeat(6)}{^a^} ${taken.repeat(3)}{^a \\{^a ${taken.repeat(6)}z=}`))
})

it('ends a chain of openers at a brace of a sort that no round asked for', () => {
  const html = `<blockquote><p><mark>{=x {_u {=x {^a {^a ${'{=x '.repeat(9)}z</mark></p>`
    + `<p><sup>${'{^a '.repeat(7)}{=x ${'{^a '.repeat(6)}z</sup></p></blockquote>`
  expect(lines(html)[0]).toEqual(writtenAs(`> {=\\{=x {_u \\{=x {^a \\{^a ${'\\{=x '.repeat(9)}z=}`))
})

// carve#8702: the capped jump passes over the brackets that the single rounds pass over.
it.each([
  ['[[^[[[^[[[^[[[^[[[^[*/}^[x]', '\\[\\[^\\[[\\[^\\[[\\[^\\[[\\[^\\[[\\[^\\[*/}^\\[x]'],
  [`${'[^['.repeat(8)}[[^${'[[^'.repeat(4)}[*/}^[x]`,
    `${'\\[^\\['.repeat(8)}[\\[^${'\\[\\[^'.repeat(4)}\\[*/}^\\[x]`],
])('leaves a bracket bare that no round asks for in %j', (input, expected) => {
  expect(lines(input)[0]).toEqual(writtenAs(expected))
})

it('takes the rounds of uneven bracket runs several at once', () => {
  const parses = (count: number): number =>
    writeTreeWithStats(importDocument(`${'[[[^'.repeat(count)}[*/}^[x]`, { from: 'html' }).tree, undefined).stats.parses
  expect(parses(400)).toBeLessThanOrEqual(parses(50) + 12)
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
  // The bare text opens nothing on the bracket of a note, so it reports no kind.
  '^[\\[x] [y[^](u)\n',
  // A pair or a closer of the content: only the reported openers take a backslash (CC-8869).
  '[\\]\\[[^](u)\n',
  '\\![\\][^](u)\n',
  '[\\[x[y]z[^](u)\n',
])('leaves the caret label bare in %j', (source) => {
  expect(format(source)).toBe(source)
})

// C2-I-118: the brackets that the rounds pass over can reach the depth cap of the reader, which then opens no emphasis.
it.each(['[ ', '[[[^'])('keeps the emphasis behind more bare %j than the depth cap', (run) => {
  const imported = importDocument(`<p>${`<b>q</b>${run}`.repeat(205)}[*/}^[x]</p>`, { from: 'html' })
  expect(imported.diagnostics).toEqual([])
  expect(imported.source).not.toMatch(/(?<!\\)\[/)
  expect(writeTreeWithStats(imported.tree, undefined).stats.parses).toBeLessThan(30)
})

it('leaves brackets bare that do not nest, next to a block past the depth cap', () => {
  const pairs = '[a] '.repeat(220).trimEnd()
  const { source, diagnostics } = importDocument(
    `<blockquote><p>${pairs}</p><p>${'<b>q</b>[ '.repeat(215)}z</p></blockquote>`, { from: 'html' })
  expect(diagnostics).toEqual([])
  expect(source.split('\n')[0]).toBe(`> ${pairs}`)
})
