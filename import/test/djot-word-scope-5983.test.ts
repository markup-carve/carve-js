import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps emphasis outside the span of a following Djot word attribute (carve-js#5983)', () => {
  const result = importDocument('a *b*c{#x}', { from: 'djot' })
  expect(result.source).toBe('a *b*[c]{#x}\n')
  expect(render(result.source)).toBe('<p>a <strong>b</strong><span id="x">c</span></p>')
  expect(importDocument('# *H*a{#x}', { from: 'djot' }).source).toBe('= *H*[a]{#x}\n')
})
