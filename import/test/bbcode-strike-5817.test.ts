import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps the BBCode s tag as strike (carve-js#5817, 0.1 test/bbcode-migrate.test.ts)', () => {
  const result = importDocument('[s]gone[/s]', { from: 'bbcode' })
  expect(result.source).toBe('{~gone~}\n')
  expect(result.document.children[0]).toMatchObject({ type: 'paragraph', children: [{ type: 'strike' }] })
  expect(render(result.source)).toBe('<p><s>gone</s></p>')
  expect(result.diagnostics).toEqual([])

  const nested = importDocument('[b]a[s]b[/s]c[/b]', { from: 'bbcode' })
  expect(render(nested.source)).toBe('<p><strong>a<s>b</s>c</strong></p>')
  const table = importDocument('[table][tr][td][s]gone[/s][/td][/tr][/table]', { from: 'bbcode' })
  expect(render(table.source)).toContain('<s>gone</s>')
})
