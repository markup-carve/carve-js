import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const around = (block: string): string => `b[^q]\n\n[^q]: two\n\n${block}a[^1]\n\np\n\n[^1]: one\n`

it.each(['# ', '## ', '{.x}\n# ', '# {% c %}', '# \n\n## '])('keeps a Djot note below the empty heading %j in place', heading => {
  for (const constructs of [false, true]) {
    const imported = importDocument(around(`${heading}\n\n`), { from: 'djot', constructs })
    expect(imported.source).toBe(around(''))
    expect(imported.diagnostics.map(entry => entry.code)).toContain('structure-unspellable')
  }
})

it.each(['[]{.x}', '[](u)', '[ ](u)', '*[]{.x}*'])('counts the Djot paragraph %j before a note', block => {
  expect(importDocument(around(`${block}\n\n`), { from: 'djot' }).source).toBe(around(`${block}\n\n`))
})

it.each(['{% c %}', '[]{}', '*{% c %}*', '$``', '[]{.critic-comment}', '[]{onclick=x}',
  '[]{data-carve-ref=x}'])('does not count the empty Djot paragraph %j before a note', block => {
  expect(importDocument(around(`${block}\n\n`), { from: 'djot' }).source).toBe(around(''))
})

it('counts a Djot paragraph of two comments, which keeps its space', () => {
  expect(importDocument(around('{% c %} {% d %}\n\n'), { from: 'djot' }).source).toBe(around('{%%}\n\n'))
})

it.each([
  '[]{.comment-start data-comment-id=x}[]{.comment-end data-comment-id=x}',
  '[]{ONCLICK=x}', '[]{Data-carve-ref=x}', '[](javascript:alert(1))', '[ ](javascript:foo)', '![](javascript:foo)',
  '![][ref]\n\n[ref]: javascript:foo',
])('does not count the dropped Djot paragraph %j before its note', block => {
  const input = `b[^q]\n\n${block}\n\n[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe('b[^q]\n\n[^q]: two\n\np\n')
})

it('counts an unmatched comment-end span before its note', () => {
  const input = 'b[^q]\n\n[]{.comment-end data-comment-id=x}\n\n[^q]: two\n\np\n'
  expect(importDocument(input, { from: 'djot' }).source).toBe(input)
})

it('does not count a comment-end claimed from an earlier paragraph', () => {
  const input = 'b[^q]\n\n[]{.comment-start data-comment-id=x}\n\n[]{.comment-end data-comment-id=x}\n\n[^q]: two\n\np\n'
  expect(importDocument(input, { from: 'djot' }).source).toBe('b[^q]\n\n[^q]: two\n\np\n')
})

it('does not count a comment-end claimed by a nested start', () => {
  const input = 'b[^q]\n\n*[]{.comment-start data-comment-id=x}*\n\n[]{.comment-end data-comment-id=x}\n\n[^q]: two\n\np\n'
  expect(importDocument(input, { from: 'djot' }).source).toBe('b[^q]\n\n[^q]: two\n\np\n')
})

it.each([
  ['[]{.comment-start data-comment-id=x}', '*[]{.comment-end data-comment-id=x}*'],
  ['[]{.comment-start Data-Comment-Id=x}', '[]{.comment-end data-comment-id=x}'],
  ['[]{.comment-start}', '[]{.comment-end}'],
])('does not count a claimed comment end %j then %j', (start, end) => {
  const input = `b[^q]\n\n${start}\n\n${end}\n\n[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe('b[^q]\n\n[^q]: two\n\np\n')
})

it.each([
  ['[](javascript:foo){.x}', '[]{.x}'],
  ['![](javascript:foo){.x}', '[]{.x}'],
  ['![x](javascript:foo)', 'x'],
])('counts the fallback of denied Djot media %j', (block, kept) => {
  const input = `b[^q]\n\n${block}\n\n[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe(`b[^q]\n\n${kept}\n\n[^q]: two\n\np\n`)
})

it.each([
  ['![][ref]\n\n[ref]: /ok', '![](/ok)'],
  ['![][ref]', '![][ref]'],
  ['![][REF]\n\n[ref]: /ok', '![][REF]'],
  ['![][REF]\n\n[ref]: javascript:foo', '![][REF]'],
  ['![][REF]\n\n[REF]: /ok', '![](/ok)'],
])('counts an empty Djot reference image %j before its note', (block, kept) => {
  const input = `b[^q]\n\n${block}\n\n[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe(`b[^q]\n\n${kept}\n\n[^q]: two\n\np\n`)
})

it('drops a comment end whose start class has leading whitespace', () => {
  const input = 'b[^q]\n\n[]{class=" comment-start" data-comment-id=x}\n\n' +
    '[]{.comment-end data-comment-id=x}\n\n[^q]: two\n\np\n'
  expect(importDocument(input, { from: 'djot' }).source).toBe('b[^q]\n\n[^q]: two\n\np\n')
})
