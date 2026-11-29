import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

describe('released GFM abbreviation expansion spellings (carve#7123)', () => {
  // Port of carve-php 0.1.18 tests/MarkdownImportFixedPointTest.php::testImportUsesWriterSpellings.
  it.each([
    ['~~strike~~', '~strike~'],
    ['*italic*', '/italic/'],
    ['~~*both*~~', '~/both/~'],
    ['*~~both~~*', '/~both~/'],
    ['<del>strike</del>', '~strike~'],
    ['<s>strike</s>', '~strike~'],
  ])('imports %s as the released expansion', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(render(result.document)).toBe(`<p><abbr title="${expected}">A</abbr></p>`)
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })

  it('keeps tag-looking attribute text and literal private-use characters', () => {
    const attribute = importDocument('*[A]: <img alt="<del>" src="/x">\n\nA\n', { from: 'gfm' })
    expect(attribute.source).toContain('<del>')
    expect(attribute.source).not.toContain('![~]')
    const chars = '\uE000 \uE001'
    const literal = importDocument(`*[A]: ~~word~~ ${chars}\n\nA\n`, { from: 'gfm' })
    expect(literal.source).toBe(`*[A]: ~word~ ${chars}\n\nA\n`)
  })

  it.each([
    ['one<br>two', 'one`<br>`{=html}two'],
    ['~~x~~<br>y', '~x~`<br>`{=html}y'],
    ['a<br title="a`b">c', 'a``<br title="a`b">``{=html}c'],
    ['~~x~~<code><br></code><br>y', '~x~`<code>`{=html}`<br>`{=html}`</code>`{=html}`<br>`{=html}y'],
    ['`<code>`', '`<code>`'],
    ['<code>x</code>', '`x`'],
    ['<code>x</code> and `y`', '`x` and `y`'],
  ])('keeps the HTML break in %s inside the definition line', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })

  it.each([
    ['<del class="x">word</del>', '{-word-}{.x}'],
    ['~~x~~<span title="<br>">y</span><br>z', '~x~[y]{title=<br>}`<br>`{=html}z'],
    ['<del><del class="x">x</del>y</del>', '~{-x-}{.x}y~'],
    ['<del><del>x</del>y</del>', '~{-x-}y~'],
    ['<script><del>x</del></script>', '`<script>`{=html}`<del>`{=html}x`</del>`{=html}`</script>`{=html}'],
  ])('keeps authored attributes and scans only real breaks in %s', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })

  it('keeps strike-looking script content literal after an unmatched closing tag', () => {
    const result = importDocument('*[A]: <script>const s="</code><del>x</del>";</script>\n\nA\n', { from: 'gfm' })
    expect(result.source).toContain('`<del>`{=html}x`</del>`{=html}')
    expect(result.source).not.toContain('~x~')
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })
})
