import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

describe('released GFM abbreviation expansion spellings (carve#7123)', () => {
  // Port of carve-php 0.1.18 tests/MarkdownImportFixedPointTest.php::testImportUsesWriterSpellings.
  it.each([
    ['`foo\nbar`', '`foo bar`'],
    ['``foo\nbar``', '`foo bar`'],
    ['before `foo\nbar` after', 'before `foo bar` after'],
    ['[link](/url) `foo\nbar`', '[link](/url) `foo bar`'],
    ['`foo\nbar` ~~strike~~', '`foo bar` ~strike~'],
    ['`&amp;\nfoo`', '`&amp; foo`'],
    ['`&#38;\nfoo`', '`&#38; foo`'],
    ['` foo\nbar `', '`foo bar`'],
    ['`  foo\nbar  `', '` foo bar `'],
    ['`   foo\nbar   `', '`  foo bar  `'],
    ['``  foo\nbar  ``', '` foo bar `'],
    ['`  foo\nbar `', '` foo bar`'],
    ['` foo\nbar  `', '`foo bar `'],
  ])('keeps an authored definition when GFM code spans a line ending in %s', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })

  it('keeps a line ending outside code as a paragraph separator', () => {
    expect(importDocument('*[A]: `foo\nbar`\n*[B]: beta\n\nA B\n', { from: 'gfm' }).source)
      .toBe('*[A]: `foo bar`\n\n*[B]: beta\n\nA B\n')
  })

  it.each([
    ['> *[A]: `foo\n> bar`\n> A\n', '> A\n\n*[A]: `foo bar`\n'],
    ['- *[A]: `foo\n  bar`\n  A\n', '- A\n\n*[A]: `foo bar`\n'],
  ])('omits container prefixes from a multiline code expansion', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })

  it.each([
    ['>  *[A]: `foo\n>  bar`\n>  A\n', '> A\n\n*[A]: `foo bar`\n'], // carve-js#5907
    ['- > *[A]: `foo\n  > bar`\n  > A\n', '- > A\n\n*[A]: `foo bar`\n'],
  ])('keeps GFM code content when released 0.1 dropped or split it', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })

  it('leaves a source-escaped multiline definition marker literal', () => {
    const input = '\\*[A]: `foo\nbar`\n\nA\n'
    expect(importDocument(input, { from: 'gfm' }).source).toBe('\\*[A]: `foo bar`\n\nA\n')
  })

  it('keeps entities inside single-line code literal and decodes plain text', () => {
    expect(importDocument('*[A]: `&amp;` and &amp;\n\nA\n', { from: 'gfm' }).source)
      .toBe('*[A]: `&amp;` and &\n\nA\n')
  })

  it.each([
    ['`x` <code><br></code><br>y', '`x` `<code>`{=html}`<br>`{=html}`</code>`{=html}`<br>`{=html}y'],
    ['<code><br></code> `x`', '`<code>`{=html}`<br>`{=html}`</code>`{=html} `x`'],
    ['`<code>` <code><br></code>', '`<code>` `<code>`{=html}`<br>`{=html}`</code>`{=html}'],
    ['`x` <code>a<br>b</code>', '`x` `<code>`{=html}a`<br>`{=html}b`</code>`{=html}'],
    ['`x` <pre><code>a<br>b</code></pre>', '`x` `<pre>`{=html}`<code>`{=html}a`<br>`{=html}b`</code>`{=html}`</pre>`{=html}'],
  ])('preserves authored raw code tags beside a code span in %s', (input, expected) => {
    expect(importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' }).source).toBe(`*[A]: ${expected}\n\nA\n`)
  })

  it.each([
    ['<script>x</script> *em*', '`<script>`{=html}x`</script>`{=html} /em/'],
    ['<style>x</style> *em*', '`<style>`{=html}x`</style>`{=html} /em/'],
    ['<textarea>x</textarea> *em*', '`<textarea>`{=html}x`</textarea>`{=html} /em/'],
    ['<script>x</script> `code`', '`<script>`{=html}x`</script>`{=html} `code`'],
    ['<script>x</script> <code><br></code> *em*',
      '`<script>`{=html}x`</script>`{=html} `<code>`{=html}`<br>`{=html}`</code>`{=html} /em/'],
  ])('parses raw HTML first in its authored inline context: %s', (input, expected) => {
    expect(importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' }).source).toBe(`*[A]: ${expected}\n\nA\n`)
  })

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
    ['<del class="x">word</del>', '`<del class="x">`{=html}word`</del>`{=html}'],
    ['~~x~~<span title="<br>">y</span><br>z', '~x~`<span title="<br>">`{=html}y`</span>`{=html}`<br>`{=html}z'],
    ['<del><del class="x">x</del>y</del>', '~`<del class="x">`{=html}x~y`</del>`{=html}'],
    ['<del><del>x</del>y</del>', '`<del>`{=html}~x~y`</del>`{=html}'],
    ['<script><del>x</del></script>', '`<script>`{=html}~x~`</script>`{=html}'],
  ])('keeps authored attributes and scans only real breaks in %s', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })

  it('reads a strike pair inside script content as both released importers did', () => {
    const result = importDocument('*[A]: <script>const s="</code><del>x</del>";</script>\n\nA\n', { from: 'gfm' })
    expect(result.source).toBe('*[A]: `<script>`{=html}const s=\\"`</code>`{=html}~x~\\";`</script>`{=html}\n\nA\n')
    expect(result.diagnostics.filter(d => d.channel !== 'import-assessment')).toEqual([])
  })
})
