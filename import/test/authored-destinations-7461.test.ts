import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const LOSSES = /unspellable|refused|denied|dropped/u

describe.each(['markdown', 'gfm'] as const)('carve#7461: %s import keeps authored destinations', from => {
  const imported = (input: string): string => {
    const result = importDocument(input, { from })
    expect(result.diagnostics.map(entry => entry.code).filter(code => LOSSES.test(code)), input).toEqual([])
    return result.source
  }

  it('writes the destinations and the definition of the report unchanged, with no loss', () => {
    const input = '[guide](/größe) and [w](C:\\dir\\a.txt)\n\n[g]\n\n[g]: /größe\n'
    expect(imported(input)).toBe(input)
    expect(imported('[a](/x[1].png)\n')).toBe('[a](/x[1].png)\n')
  })

  it('decodes character references to the character, as 0.1 did', () => {
    expect(imported('[guide](/gr&ouml;&szlig;e)\n')).toBe('[guide](/größe)\n')
    expect(imported('![i](/a&quot;b&#92;c "t")\n')).toBe('![i](/a"b\\c "t")\n')
    expect(imported('[g]\n\n[g]: /gr&ouml;&szlig;e\n')).toBe('[g]\n\n[g]: /größe\n')
  })

  it('encodes what would end the destination and controls', () => {
    expect(imported('[a](</ö x&Tab;y&#127;>)\n')).toBe('[a](/ö%20x%09y%7F)\n')
    expect(imported('[f]\n\n[f]: a&NewLine;b\n')).toBe('[f]\n\n[f]: a%0Ab\n')
    expect(imported('[a](/b\u00a0c&nbsp;d)\n')).toBe('[a](/b\u00a0c\u00a0d)\n')
  })

  it('reports no loss for a definition wherever it stands', () => {
    expect(imported('[g]\n\n[g]:\n  </größe>\n')).toBe('[g]\n\n[g]: /größe\n')
    expect(imported('> [g]\n>\n> [g]: /größe\n')).toBe('> [g]\n\n[g]: /größe\n')
    expect(imported('[g\\]]\n\n[g\\]]: /größe\n')).toBe('[g\\]]\n\n[g\\]]: /größe\n')
  })

  it('reads no character reference without a semicolon in a definition', () => {
    expect(imported('[f]\n\n[f]: /?a=1&copy=2 "x &copy y"\n')).toBe('[f]\n\n[f]: /?a=1&copy=2 "x &copy y"\n')
  })

  it('keeps an angle autolink a link where Carve has no autolink for it', () => {
    for (const char of ['{', '}', '|', '^', '`', '\\', '"']) {
      const href = `https://a.b/[x]ü${char}c`
      const escaped = href.replaceAll('"', '&quot;')
      expect(render(imported(`<${href}>\n`)), char).toBe(`<p><a href="${escaped}">${href}</a></p>`)
    }
    expect(imported('<https://a.b/[x]ü>\n')).toBe('<https://a.b/[x]ü>\n')
    expect(imported('<a@b.c>\n')).toBe('<a@b.c>\n')
    expect(imported('<a@b>\n')).toBe('[a@b](mailto:a@b)\n')
  })

  it('encodes a C1 control and a decoded space in an angle autolink', () => {
    expect(imported('<https://x/a&#32;b>\n')).toBe('[https://x/a b](https://x/a%20b)\n')
    expect(render(imported('<https://x/\u0085>\n'))).toContain('href="https://x/%C2%85"')
  })

  it('mistakes no text or destination for its own mark', () => {
    expect(imported('[a](/ü) [b](&#99;arveauthoreddestination0) &#99;arveauthoreddestination0\n'))
      .toBe('[a](/ü) [b](carveauthoreddestination0) carveauthoreddestination0\n')
    expect(imported('[a](/ü) [b](carveauthoreddestination0)\n')).toBe('[a](/ü) [b](carveauthoreddestination0)\n')
  })
})
