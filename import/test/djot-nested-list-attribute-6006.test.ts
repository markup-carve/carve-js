import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

it('keeps a paragraph attribute after a nested Djot list (carve-js#6006)', () => {
  const input = '- one\n\n  1. two\n\n  {.c}\n  para\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe('- one\n  . two\n\n  {.c}\n  para\n')
  expect(render(result.source)).toContain('<p class="c">para</p>')
  expect(result.diagnostics).toEqual([])
})

it('keeps attributed paragraphs inside list and quote containers', () => {
  for (const input of ['- one\n\n  {.c}\n  para\n', '> - one\n>\n>   {.c}\n>   para\n']) {
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('{.c}')
    expect(render(source)).toContain('<p class="c">para</p>')
  }
})
