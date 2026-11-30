import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('raw HTML in GFM abbreviation expansions (carve#7123)', () => {
  // carve-php 0.1.18 MarkdownToCarve::convert() and carve-js 0.1.17 migrateMarkdown.
  it.each([
    ['<!-- c --> <code>y</code>', '`<!-- c -->`{=html} `y`'],
    ['<!-- <script> --> <code>y</code>', '`<!-- <script> -->`{=html} `y`'],
    ['<span title="<!-- c -->">x</span> <!-- d -->', '`<span title="<!-- c -->">`{=html}x`</span>`{=html} `<!-- d -->`{=html}'],
    ['<span title="<script>">x</span> <code>y</code>', '`<span title="<script>">`{=html}x`</span>`{=html} `y`'],
    ['<script>a="<code>";</script><del>z</del>', '`<script>`{=html}a=\\"`<code>`{=html}\\";`</script>`{=html}~z~'],
  ])('writes %j as the released importers did', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })

  it('keeps a quote that held only a definition', () => {
    expect(importDocument('> *[A]: x\n\nA\n', { from: 'gfm' }).source).toBe('>\n\n*[A]: x\n\nA\n')
  })
})
