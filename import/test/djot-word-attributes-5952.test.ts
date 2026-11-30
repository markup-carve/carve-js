import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string): string => render(importDocument(input, { from: 'djot' }).source)

it('stops an escaped Djot word at an unescaped bracket, as 0.1.17 (carve-js#5952)', () => {
  expect(html('[t]\\]{.c}')).toBe('<p>[t]<span class="c">]</span></p>')
  expect(html('[t]\\}{.c}')).toBe('<p>[t]<span class="c">}</span></p>')
  expect(html('x|y\\_{.c}')).toBe('<p>x|<span class="c">y_</span></p>')
  expect(html('}a\\*{.c}')).toBe('<p>}<span class="c">a*</span></p>')
  expect(html('a{1\\]{.c}')).toBe('<p>a{<span class="c">1]</span></p>')
  expect(html('a\\_b{.c} _[t]\\]{.d}_')).toBe('<p><span class="c">a_b</span> <em>[t]<span class="d">]</span></em></p>')
  expect(html('x\n\\[t\\]\\]{.c}')).toBe('<p>x\n<span class="c">[t]]</span></p>')
})

it('keeps escaped brackets, literal brace pairs and link-text brackets inside the word', () => {
  expect(html('\\[t\\]\\]{.c}')).toBe('<p><span class="c">[t]]</span></p>')
  expect(html('w\\[^x\\]{.c}')).toBe('<p><span class="c">w[^x]</span></p>')
  expect(html('{t}\\]{.c}')).toBe('<p><span class="c">{t}]</span></p>')
  expect(html('x{a\\_b}\\]{.c}')).toBe('<p><span class="c">x{a_b}]</span></p>')
  expect(html('{a\\_b}z{.c}')).toBe('<p><span class="c">{a_b}z</span></p>')
  expect(html('\\{t}\\]{.c}')).toBe('<p><span class="c">{t}]</span></p>')
  expect(html('{ t}\\]{.c}')).toBe('<p>{ <span class="c">t}]</span></p>')
  expect(html('_}\\_{.c}')).toBe('<p><span class="c">_}_</span></p>')
  expect(html('a\\*}\\]{.c}')).toBe('<p><span class="c">a*}]</span></p>')
  expect(html('{-}\\]{.c}')).toBe('<p>{-<span class="c">}]</span></p>')
  expect(html('[x *a]b\\_{.c}*](u)')).toBe('<p><a href="u">x <strong><span class="c">a]b_</span></strong></a></p>')
  expect(html('[link x]y\\*{.c}](u)')).toBe('<p><a href="u">link <span class="c">x]y*</span></a></p>')
})

it('starts the span range at the word start in a positioned import', () => {
  const result = importDocument('x|a\\_b{.c}', { from: 'djot', constructs: true })
  expect(result.source).toBe('x|[a_b]{.c}\n')
  expect(result.constructs).toContainEqual({ construct: 'span', node: 'span', status: 'preserved',
    range: { startOffset: 2, endOffset: 6 } })
})
