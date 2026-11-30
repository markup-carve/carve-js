import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('writes an empty Djot term as an empty line comment (carve#7156, djot.js definition_lists.test)', () => {
  const result = importDocument(': ```\n  ok\n  ```\n', { from: 'djot' })
  expect(result.source).toBe(':: %%\n: ```\n  ok\n  ```\n')
  expect(result.diagnostics.filter(entry => entry.code === 'structure-unspellable')).toEqual([])
  expect(render(result.source)).toBe('<dl>\n  <dt></dt>\n  <dd>\n    <pre><code>ok\n</code></pre>\n  </dd>\n</dl>')
})

it('keeps an empty term after a full entry and inside a quote (carve#7156)', () => {
  expect(importDocument(': a\n\n  b\n\n: ```\n  x\n  ```\n', { from: 'djot' }).source).toBe(':: a\n: b\n:: %%\n: ```\n  x\n  ```\n')
  expect(importDocument('> : > q\n', { from: 'djot' }).source).toBe('> :: %%\n> : > q\n')
})

it('still drops an empty HTML term (C2-M-069)', () => {
  expect(importDocument('<dl><dt></dt><dd>x</dd></dl>', { from: 'html' }).source).not.toContain('%%')
})
