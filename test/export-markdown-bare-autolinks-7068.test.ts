// Ports of carve-js 0.1.17 test/markdown-image-alt-text.test.ts (bare URLs outside the image) and
// test/markdown-autolink-carrier-keeps-list-marker-escape.test.ts (carve#7068): text that GFM would autolink is
// escaped where the autolink would start, so a reimport keeps it as text.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import type { Inline } from '../src/ast.ts'
import { toMarkdown } from '../src/export/index.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'
import { documentOf, paragraph } from './support/tree.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('Markdown export of text GFM would autolink (carve#7068)', () => {
  it.each([
    ['https://example.com www.example.com\n', 'https\\://example.com www\\.example.com\n'],
    ['See https://x.io and www.y.org\n', 'See https\\://x.io and www\\.y.org\n'],
    ['[w]{.a}[ww.x.org]{.b}\n', 'www\\.x.org\n'],
    ['ftp://x.y HTTP://A.B\n', 'ftp\\://x.y HTTP\\://A.B\n'],
    ['a@b.co\n', 'a<!---->@b.co\n'],
    ['# www.x.org\n', '# www\\.x.org\n'],
    ['- https://x.io\n', '- https\\://x.io\n'],
    ['| www.x | a@b.co |\n', '|  |  |\n| --- | --- |\n| www\\.x | a<!---->@b.co |\n'],
    ['text[^1]\n\n[^1]: www.x\n', 'text[^1]\n\n[^1]: www\\.x\n'],
    ['_a user@example.com_\n', '\\_a user<!---->@example.com\\_\n'],
    ['*_a user@example.com_*\n', '**\\_a user<!---->@example.com\\_**\n'],
    ['a@b.co._ a@.b.co\n', 'a<!---->@b.co._ a<!---->@.b.co\n'],
    ['::: |\nwww.x a@b.co\n:::\n', 'www\\.x a<!---->@b.co\n'],
  ])('escapes the autolink opener in %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })

  it.each([
    ['xhttps://a.b awww.x 1www.x\n', 'xhttps://a.b awww.x 1www.x\n'],
    ['[www.x](u) www.y\n', '[www.x](u) www\\.y\n'],
    ['`www.x` www.y\n', '`www.x` www\\.y\n'],
    ['{/www/}.x\n', '*www*.x\n'],
    [':https://ex.org\n', ':https://ex.org\n'],
    ['a@b\n', 'a@b\n'],
    ['@b.co\n', '@b.co\n'],
    // 0.1.17 kept an uppercase prefix as written; the ticket's Expected follows 0.1.
    ['WWW.x.org\n', 'WWW.x.org\n'],
    ['user@example.com_\n', 'user@example.com_\n'],
    ['a_b user@example.com_\n', 'a_b user@example.com_\n'],
  ])('leaves %j where GFM forms no autolink', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})

describe('Markdown export of text a flattened inline writes (carve#7068)', () => {
  const line = (...children: Inline[]): string => toMarkdown(documentOf(paragraph(...children))).output

  it('reads an inline extension as the text it writes, with no boundary around it', () => {
    expect(line({ type: 'inline_extension', name: 'kbd', children: [{ type: 'text', value: 'www' }] } as Inline, { type: 'text', value: '.x' }))
      .toBe('www\\.x\n')
  })

  it('reads the escaped underscores of the fallback of an inline extension', () => {
    const extension: ExtensionDefinition = {
      name: 'test.foo', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'foo' },
      transform: (claim) => claim.form === 'inline' ? {
        type: 'inline_extension', name: 'test.foo', version: '1', children: [{ type: 'text', value: 'n' }], fallback: claim.children,
      } : null,
    }
    const extensions = [extension]
    expect(toMarkdown(parse(':foo[_x `y` a@b.co_].', { extensions }), { extensions }).output).toBe('\\_x `y` a<!---->@b.co\\_.\n')
  })

  it('escapes across an abbreviation whose expansion the derived-text budget refuses', () => {
    const span = { type: 'span', attrs: { keyValues: [['abbr', 'long']] }, children: [{ type: 'text', value: 'www' }] } as Inline
    expect(withSnippetLimits({ derivedTextBytes: 1 }, () => line(span, { type: 'text', value: '.x' }))).toBe('www\\.x\n')
  })
})
