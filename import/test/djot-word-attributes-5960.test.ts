import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string): string => render(importDocument(input, { from: 'djot' }).source)

it('stops an unescaped Djot word at a bracket, brace, pipe or angle bracket, as 0.1.17 (carve-js#5960)', () => {
  expect(html('[t]z{.c}')).toBe('<p>[t]<span class="c">z</span></p>')
  expect(html('x|yz{.c}')).toBe('<p>x|<span class="c">yz</span></p>')
  expect(html('<x>z{.c}')).toBe('<p>&lt;x&gt;<span class="c">z</span></p>')
  expect(html('x>z{.c}')).toBe('<p>x&gt;<span class="c">z</span></p>')
  expect(html('}az{.c}')).toBe('<p>}<span class="c">az</span></p>')
  expect(html('x]yz{.c}')).toBe('<p>x]<span class="c">yz</span></p>')
  expect(html('x[yz{.c}')).toBe('<p>x[<span class="c">yz</span></p>')
  expect(html('a[t]z{.c}')).toBe('<p>a[t]<span class="c">z</span></p>')
  expect(html('_a[t]1{#i}_')).toBe('<p><em>a[t]<span id="i">1</span></em></p>')
})

it('keeps the djot.js word where 0.1.17 keeps it whole', () => {
  expect(html('{a}z{.c}')).toBe('<p><span class="c">{a}z</span></p>')
  expect(html('x}{.c}')).toBe('<p><span class="c">x}</span></p>')
  expect(html('b\n|z{.c}')).toBe('<p>b\n<span class="c">|z</span></p>')
  expect(html('[link x]y{.c}](u)')).toBe('<p><a href="u">link <span class="c">x]y</span></a></p>')
})

it('starts the span range at the cut in a positioned import', () => {
  const result = importDocument('x|ab{.c}', { from: 'djot', constructs: true })
  expect(result.source).toBe('x|[ab]{.c}\n')
  expect(result.constructs).toContainEqual({ construct: 'span', node: 'span', status: 'preserved',
    range: { startOffset: 2, endOffset: 4 } })
})

it('repairs a word after a paragraph of many text nodes', () => {
  const result = importDocument('\\*'.repeat(130_000) + ' x|ab{.c}', { from: 'djot' })
  expect(result.source.endsWith(' x|[ab]{.c}\n')).toBe(true)
})
