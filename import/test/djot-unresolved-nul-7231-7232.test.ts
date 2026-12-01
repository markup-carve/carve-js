import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps a Djot-unresolved link literal after NUL makes its key match heading text (carve#7231)', () => {
  const result = importDocument('# a\0\n\n[a�][]', { from: 'djot' })
  expect(result.source).toBe('= a�\n\n\\[a�]\\[]\n')
  expect(render(result.source)).toBe('<section id="a�">\n  <h1>a�</h1>\n  <p>[a�][]</p>\n</section>')
})

it('keeps formatting inside a shadowed reference label (carve#7231)', () => {
  const result = importDocument('# a\0\n\n[*x*][a�]', { from: 'djot' })
  expect(result.source).toBe('= a�\n\n\\[*x*]\\[a�]\n')
  expect(render(result.source)).toBe('<section id="a�">\n  <h1>a�</h1>\n  <p>[<strong>x</strong>][a�]</p>\n</section>')
})

it('keeps attached attributes as literal text when the link element is lost (carve#7231)', () => {
  const result = importDocument('# a\0\n\n[*x*][a�]{.c}', { from: 'djot' })
  expect(result.source).toBe('= a�\n\n\\[*x*]\\[a�]{.c}\n')
  expect(render(result.source)).toContain('<p>[<strong>x</strong>][a�]{.c}</p>')
})

it.each([
  ['[x][a�]{title="]["}', '[x][a�]{title="]["}'],
  ['[x][a�]{% comment }{.c}', '[x][a�]{% comment }{.c}'],
  ['[x][a�]{.c}{oops}', '[x][a�]{.c}{oops}'],
  ['[x][a�]{.c}{#id}{oops}', '[x][a�]{.c}{#id}{oops}'],
])('keeps a shadowed link with attached attribute text %s (carve#7231)', (input, plain) => {
  const result = importDocument(`# a\0\n\n${input}`, { from: 'djot' })
  expect(render(result.source)).toContain(`<p>${plain}</p>`)
})

