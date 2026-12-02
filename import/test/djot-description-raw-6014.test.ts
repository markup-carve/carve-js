import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps a Djot raw block separate from the next paragraph in a hosted description (carve-js#6014)', () => {
  const input = '- : ``` =html\n    <b>x</b>\n    ```\n\n    p\n'
  expect(importDocument(input, { from: 'djot' }).source)
    .toBe('- :: %%\n  : ```=html\n    <b>x</b>\n    ```\n\n    p\n')
})

it.each([
  '1. : ``` =html\n     a\n     ```\n\n     p\n',
  '> - : ``` =html\n>     a\n>     ```\n>\n>     p\n',
  '::: box\n- : ``` =html\n    a\n    ```\n\n    p\n:::\n',
])('keeps raw and paragraph as sibling description blocks: %j', input => {
  const result = importDocument(input, { from: 'djot' })
  const description = JSON.stringify(result.document).match(/"type":"definition_description","children":\[(.*?)\]/u)?.[1]
  expect(description).toContain('"type":"raw_block"')
  expect(description).toContain('"type":"paragraph"')
})
