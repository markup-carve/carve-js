import { expect, it } from 'vitest'
import { render } from '../public/index.ts'
import { importDocument } from '../public/formats.ts'

it('carve#7026: the public GFM and Markdown importer keeps dollars literal unless math is enabled', () => {
  // Port of the 0.1 default and opt-in checks in test/markdown-migrate.test.ts.
  for (const from of ['markdown', 'gfm'] as const) {
    const result = importDocument('costs $5-$10 today', { from })
    expect(result.source).toBe('costs $5-$10 today\n')
    expect(render(result.source)).toBe('<p>costs $5-$10 today</p>')
    expect(importDocument('value $a+b$ here', { from, math: true }).source).toBe('value $`a+b` here\n')
  }
})
