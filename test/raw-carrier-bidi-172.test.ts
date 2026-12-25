// C2-H-172: only raw content that is written unescaped keeps its bidirectional controls.
import { describe, expect, it } from 'vitest'
import { roundTrip } from '../import/scripts/roundtrip-harness.ts'
import { render } from '../src/index.ts'

describe('C2-H-172: escaped raw content', () => {
  it.each<[string, string, string]>([
    ['inline', 'a`x\u202ey`{=html}', '<p>a<span data-carve-raw="html">xy</span></p>'],
    ['a block', '```=html\nx\u2066y\n```', '<pre><code class="language-html">xy\n</code></pre>'],
  ])('of %s drops its bidirectional controls under roundtrip', (_name, source, html) => {
    expect(render(source, { roundtrip: true })).toBe(html)
  })

  it('keeps them where it is written as it is', () => {
    expect(render('a`x\u202ey`{=html}', { roundtrip: true, rawHtml: true })).toBe('<p>ax\u202ey</p>')
  })

  it.each(['a`x\u202ey`{=html}', 'a`\u202e`{=html}b'])('%j is a loss that the roundtrip harness knows', (source) => {
    const { equal, classes, losses } = roundTrip(source)
    expect({ equal, classes }).toEqual({ equal: true, classes: [] })
    expect(losses).toEqual(['C2-H-176 C2-H-172 characters'])
  })
})
