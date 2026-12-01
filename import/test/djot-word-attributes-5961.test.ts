import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string): string => render(importDocument(input, { from: 'djot' }).source)

it('keeps closed emphasis before an attributed word separate, as Djot does (carve-js#5983, carve#7054)', () => {
  expect(html('*s*z{.c}')).toBe('<p><strong>s</strong><span class="c">z</span></p>')
  expect(html('_e_z{.c}')).toBe('<p><em>e</em><span class="c">z</span></p>')
  expect(html('*s*\\]{.c}')).toBe('<p><strong>s</strong><span class="c">]</span></p>')
  expect(html('^s^z{.c}')).toBe('<p><sup>s</sup><span class="c">z</span></p>')
  expect(html('x*s*z{.c}')).toBe('<p>x<strong>s</strong><span class="c">z</span></p>')
  expect(html('a *a*b*c*z{.c}')).toBe('<p>a <strong>a</strong>b<strong>c</strong><span class="c">z</span></p>')
  expect(html('*s\\]*z{.c}')).toBe('<p><strong>s]</strong><span class="c">z</span></p>')
  expect(html('[x_e_yz{.c}](u)')).toBe('<p><a href="u">x<em>e</em><span class="c">yz</span></a></p>')
})

it('keeps emphasis out of the word where the 0.1.17 word stops inside it', () => {
  expect(html('*a b*z{.c}')).toBe('<p><strong>a b</strong><span class="c">z</span></p>')
  expect(html('*[t]*z{.c}')).toBe('<p><strong>[t]</strong><span class="c">z</span></p>')
  expect(html('{*s*}z{.c}')).toBe('<p><strong>s</strong><span class="c">z</span></p>')
  expect(html('*s* z{.c}')).toBe('<p><strong>s</strong> <span class="c">z</span></p>')
})

it('starts the span range at the word after emphasis in a positioned import', () => {
  const result = importDocument('a *s*z{.c}', { from: 'djot', constructs: true })
  expect(result.source).toBe('a *s*[z]{.c}\n')
  expect(result.constructs).toContainEqual({ construct: 'span', node: 'span', status: 'preserved',
    range: { startOffset: 5, endOffset: 6 } })
})
