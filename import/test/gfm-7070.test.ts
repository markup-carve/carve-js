import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7070: authored GFM references', () => {
  it('ports the 0.1 footnote and alert assertions', () => {
    // test/a-reference-definition-in-a-footnote-body-is-the-documents.test.ts
    expect(fromGfm('a[^1]\n\n[^1]: [x][r]\n\n    [r]: <https://e>\n'))
      .toBe('a[^1]\n\n[^1]: [x][r]\n\n[r]: https://e\n')
    // test/a-markdown-github-alert-imports-as-an-admonition.test.ts
    expect(fromGfm('[!NOTE]: /u\n\n>\n> [!NOTE]\n> x\n'))
      .toBe('> [!NOTE][]\n> x\n\n[!NOTE]: /u\n')
  })

  it('keeps unused and empty definitions and the authored URI autolink form', () => {
    // test/a-link-reference-definition-folds-at-any-indent.test.ts
    expect(fromGfm('[a]: /u\n---\n')).toBe('***\n\n[a]: /u\n')
    // test/a-markdown-github-alert-imports-as-an-admonition.test.ts
    expect(fromGfm('[^a]:\n    > \\[!NOTE]\n    > x\n')).toBe('[^a]: > [!NOTE]\n  > x\n')
    // test/a-markdown-empty-destination-is-a-link.test.ts
    // C2-W-056: `[r]:` is text in 0.2, so the reference is written inline (carve#7153).
    expect(fromGfm('[w][r]\n\n[r]: <>\n')).toBe('[w]()\n')
    // test/a-markdown-destination-keeps-non-ascii.test.ts
    for (const href of ['https://e.com/a[b]', 'https://e.com/ü']) {
      expect(fromGfm(`<${href}>\n`)).toBe(`<${href}>\n`)
    }
    expect(fromGfm('[x](/u) [x][r]\n\n[r]: /u\n')).toBe('[x](/u) [x][r]\n\n[r]: /u\n')
    expect(fromGfm('[https://e.com/ü](https://e.com/ü) <https://e.com/ü>\n'))
      .toBe('[https://e.com/ü](https://e.com/ü) <https://e.com/ü>\n')
    // test/writer-link-tail-backtick.test.ts keeps a URI backtick on the link route.
    expect(fromGfm('<http://foo.bar.`baz>`\n'))
      .toBe('[http://foo.bar.\\`baz](http://foo.bar.`baz)\\`\n')
  })

  it('keeps mixed-case unused notes and references with rendered or nested labels', () => {
    expect(fromGfm('[^X]: note\n')).toBe('[^x]: note\n')
    expect(fromGfm('[a *b*][r]\n\n[r]: /u\n')).toBe('[a /b/][r]\n\n[r]: /u\n')
    expect(fromGfm('[a &amp; b][r]\n\n[r]: /u\n')).toBe('[a & b][r]\n\n[r]: /u\n')
    expect(fromGfm('[![a](/i)][r]\n\n[r]: /u\n')).toBe('[![a](/i)][r]\n\n[r]: /u\n')
    expect(fromGfm('[x][r]\n\n[r]: /a&amp;b\n')).toBe('[x][r]\n\n[r]: /a&b\n')
    expect(fromGfm('<a@b.com>\n')).toBe('<a@b.com>\n')
    expect(fromGfm('<mailto:a@b.com>\n')).toBe('<mailto:a@b.com>\n')
    expect(fromGfm('[^a]: [x][r]\n\n[r]: /u\n')).toBe('[^a]: [x][r]\n\n[r]: /u\n')
    expect(fromGfm('[x][r]\n\n[r]: /u "a &amp; b"\n')).toBe('[x][r]\n\n[r]: /u "a & b"\n')
    expect(fromGfm('[x](/a&amp;b) [x][r]\n\n[r]: /a&b\n'))
      .toBe('[x](/a&b) [x][r]\n\n[r]: /a&b\n')
    expect(fromGfm('[x][a&amp;b]\n\n[a&amp;b]: /u\n')).toBe('[x][a&b]\n\n[a&b]: /u\n')
  })

  it('keeps strikethrough and opt-in math labels, including unused math notes', () => {
    expect(fromGfm('[a ~~b~~][r]\n\n[r]: /u\n')).toBe('[a {-b-}][r]\n\n[r]: /u\n')
    expect(importDocument('[a $x$][r]\n\n[r]: /u\n', { from: 'gfm', math: true }).source)
      .toBe('[a $`x`][r]\n\n[r]: /u\n')
    expect(importDocument('[^a]: $x$\n', { from: 'gfm', math: true }).source).toBe('[^a]: $`x`\n')
  })

  it('keeps note references and source forms when definitions move after body content', () => {
    expect(fromGfm('a[^u]\n\n[^u]: Used\n\n[^n]: See [^u]\n'))
      .toBe('a[^u]\n\n[^u]: Used\n\n[^n]: See [^u]\n')
    expect(fromGfm('[^a]: [x](/u)\n\n[x][r]\n\n[r]: /u\n'))
      .toBe('[x][r]\n\n[^a]: [x](/u)\n\n[r]: /u\n')
    expect(fromGfm('[^a]: [x][r]\n\n[x](/u)\n\n[r]: /u\n'))
      .toBe('[x](/u)\n\n[^a]: [x][r]\n\n[r]: /u\n')
  })

  it('matches nested reference images and raw HTML within reference labels', () => {
    expect(fromGfm('[![a][i]][r]\n\n[i]: /img\n[r]: /u\n'))
      .toBe('[![a][i]][r]\n\n[i]: /img\n\n[r]: /u\n')
    expect(fromGfm('[a<br>b][r]\n\n[r]: /u\n'))
      .toBe('[a`<br>`{=html}b][r]\n\n[r]: /u\n')
    expect(fromGfm('[a <b>c][r]\n\n[r]: /u\n'))
      .toBe('[a `<b>`{=html}c][r]\n\n[r]: /u\n')
    expect(fromGfm('[a <b>c</b>][r]\n\n[r]: /u\n'))
      .toBe('[a *c*][r]\n\n[r]: /u\n')
    expect(fromGfm('[a<img src="/i" alt="x">b][r]\n\n[r]: /u\n'))
      .toBe('[a`<img src="/i" alt="x">`{=html}b][r]\n\n[r]: /u\n')
  })

  it('keeps reference forms when labels contain soft or hard line breaks', () => {
    expect(fromGfm('[a\nb][r]\n\n[r]: /u\n')).toBe('[a\nb][r]\n\n[r]: /u\n')
    expect(fromGfm('[a  \nb][r]\n\n[r]: /u\n')).toBe('[a\\\nb][r]\n\n[r]: /u\n')
    const rule = fromGfm('[a\n---][r]\n\n[r]: /u\n')
    expect(rule).toContain('][r]')
    expect(rule).toContain('[r]: /u')
    expect(render(rule)).toBe('<p><a href="/u">a\n---</a></p>')
  })

  it('uses an explicit reference form before an ambiguous parenthesis', () => {
    expect(fromGfm('[foo](not a link)\n\n[foo]: /url1\n'))
      .toBe('[foo][](not a link)\n\n[foo]: /url1\n')
  })

  it('keeps many nested reference images without repeated definition parses', () => {
    const links = Array.from({ length: 400 }, (_, index) => `[![a${index}][i${index}]][r]`)
    const images = Array.from({ length: 400 }, (_, index) => `[i${index}]: /img${index}`)
    const source = fromGfm(`${links.join('\n')}\n\n${images.join('\n')}\n[r]: /u\n`)
    expect(source.match(/\]\[r\]/gu)).toHaveLength(400)
    expect(source).toContain('[i399]: /img399')
  }, 10_000)

  it('keeps references outside an escaped-pipe table on the 0.1 route', () => {
    const input = '| [t][a\\|b] |\n|---|\n\noutside[a][a|b]\n\n[a|b]: /u\n'
    expect(fromGfm(input)).toBe('|= [t](/u) |\n\noutside[a][a|b]\n\n[a|b]: /u\n')
  })

  it('keeps escaped and entity brackets in reference keys spellable', () => {
    for (const input of ['[x][a\\]b]\n\n[a\\]b]: /u\n', '[x][a&#93;b]\n\n[a&#93;b]: /u\n',
      '[x][a\\[b]\n\n[a\\[b]: /u\n', '[x][a\\\\b]\n\n[a\\\\b]: /u\n']) {
      const result = importDocument(input, { from: 'gfm' })
      expect(render(result.source), input).toBe('<p><a href="/u">x</a></p>')
      expect(result.source, input).toContain('[x][a\\')
    }
  })

  it('keeps reference forms inside used and unused notes with escaped labels', () => {
    for (const prefix of ['', 'x[^a\\*b]\n\n']) {
      const input = `${prefix}[^a\\*b]: [link][r]\n\n[r]: /u\n`
      const source = fromGfm(input)
      expect(source, input).toContain('[^a%5C*b]: [link][r]')
      expect(source, input).toContain('[r]: /u')
      if (prefix !== '') {
        expect(source).toContain('x[^a%5C*b]')
        expect(render(source), input).toContain('<a href="/u">link</a>')
      }
    }
  })

  it('matches GFM Unicode-equivalent reference labels', () => {
    expect(fromGfm('[x][ß]\n\n[SS]: /u\n')).toBe('[x][SS]\n\n[SS]: /u\n')
    expect(fromGfm('[ß]: /one\n[SS]: /two\n\n[x][SS]\n'))
      .toBe('[x][ß]\n\n[ß]: /one\n')
  })

  it('keeps boundary spaces in formatted link and image labels', () => {
    expect(fromGfm('[a *b* ][r]\n\n[r]: /u\n')).toBe('[a /b/ ][r]\n\n[r]: /u\n')
    expect(fromGfm('[ a *b*][r]\n\n[r]: /u\n')).toBe('[ a /b/][r]\n\n[r]: /u\n')
    expect(fromGfm('![a *b* ][r]\n\n[r]: /u\n')).toBe('![a b ][r]\n\n[r]: /u\n')
    expect(fromGfm('[a &amp; b ][r]\n\n[r]: /u\n')).toBe('[a & b ][r]\n\n[r]: /u\n')
  })

  it('preserves 500 formatted and nested-image reference variants', () => {
    for (let index = 0; index < 500; index++) {
      const key = `r${index}`
      const lead = index % 8 >= 4 ? ' ' : ''
      const trail = index % 4 >= 2 ? ' ' : ''
      const label = index % 2 === 0 ? `${lead}a *b${index}*${trail}`
        : `${lead}![a${index}](/i${index})${trail}`
      const expectedLabel = index % 2 === 0 ? `${lead}a /b${index}/${trail}` : label
      const input = `[${label}][${key}]\n\n[${key}]: /u${index}\n`
      expect(fromGfm(input), input).toBe(`[${expectedLabel}][${key}]\n\n[${key}]: /u${index}\n`)
    }
  })

  it('preserves 1,000 reference and autolink variants across labels and containers', () => {
    for (let index = 0; index < 1000; index++) {
      const label = `r${index}`
      const word = `x${index}`
      const href = `https://e.test/${index}`
      const prefix = ['', '> ', '- '][index % 3]!
      const form = index % 4
      const link = form === 0 ? `[${word}][${label}]` : form === 1 ? `[${word}][]`
        : form === 2 ? `[${word}]` : `<${href}>`
      const definition = form === 0 ? `[${label}]: ${href}` : `[${word}]: ${href}`
      const input = form === 3 ? `${prefix}${link}\n` : `${prefix}${link}\n\n${definition}\n`
      expect(fromGfm(input), input).toBe(input)
    }
  })
})
