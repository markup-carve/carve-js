import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const DEFINITION = '\n\n[ref]: https://x.example/a\n'

describe('carve-js#6793: a reference link keeps its reference when its text holds a tag', () => {
  it('imports the reproduction', () => {
    const input = '[`<i>`][ref] and [`Array`][ref]' + DEFINITION
    expect(importDocument(input, { from: 'gfm' }).source).toBe(input)
  })

  it.each([
    ['`<i>`', '`<i>`'],
    ['`&lt;i&gt;`', '`&lt;i&gt;`'],
    ['*`<i>`*', '/`<i>`/'],
    ['`<i>` <i>x</i>', '`<i>` /x/'],
    ['<img src="a?x=1&amp;b=2">', '`<img src="a?x=1&amp;b=2">`{=html}'],
    ['<img src="a_b_c" alt="*x*"/>', '`<img src="a_b_c" alt="*x*"/>`{=html}'],
    ['<img src="x" alt="a > b">', '`<img src="x" alt="a > b">`{=html}'],
    ['<img alt="x  \ny" src=z>', '`<img alt="x\ny" src=z>`{=html}'],
    ['<br/>x', '`<br/>`{=html}x'],
    ['<!-- c -->x', '`<!-- c -->`{=html}x'],
    ['<b><i>x</b></i>', '`<b>`{=html}`<i>`{=html}x`</b>`{=html}`</i>`{=html}'],
  ])('keeps the reference around %j', (label, content) => {
    const result = importDocument('[' + label + '][ref]' + DEFINITION, { from: 'gfm' })
    expect(result.source).toBe('[' + content + '][ref]' + DEFINITION)
  })

  it.each(['markdown', 'gfm'] as const)('keeps the reference of a %s image whose alt text drops a tag', from => {
    for (const label of ['a<!-- c -->b', 'a<br>b', 'a<b>b</b>', 'a<i>b']) {
      const result = importDocument('![' + label + '][ref]' + DEFINITION, { from })
      expect(result.source, label).toBe('![ab][ref]' + DEFINITION)
    }
  })

  it('keeps the reference around an abbreviation with an angle bracket in its title', () => {
    const result = importDocument('[<abbr title="a > b">X</abbr>][ref]' + DEFINITION, { from: 'gfm' })
    expect(result.source).toContain('][ref]' + DEFINITION)
  })

  it('keeps a tag raw in the label of a Markdown reference, where GFM reads the pair as an element', () => {
    const input = '[<b>x</b>][ref]' + DEFINITION
    expect(importDocument(input, { from: 'markdown' }).source)
      .toBe('[`<b>`{=html}x`</b>`{=html}][ref]' + DEFINITION)
    expect(importDocument(input, { from: 'gfm' }).source).toBe('[*x*][ref]' + DEFINITION)
  })
})
