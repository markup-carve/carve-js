import { describe, expect, it } from 'vitest'
import { bbcodeHtml, importBbcode, readItems } from '../src/bbcode.ts'
import { importBbcodeItems, needsHtmlRoute } from '../src/bbcode-tree.ts'
import { importHtml } from '../src/html.ts'
import { withoutHtmlRanges } from '../src/kit.ts'

// carve-js#6318: the direct route drops an empty `[c]` / `[icode]` as the HTML route drops an empty `<code>` (C2-M-069).
describe('BBCode empty inline code', () => {
  it.each([
    ['a[c][/c]b', 'ab\n'],
    ['[icode][/icode]', '\n'],
    ['a [icode][/icode] b', 'a  b\n'],
    ['[b]x[c][/c][/b]', '*x*\n'],
    ['[quote][c][/c][/quote]', '>\n'],
    ['a[c] [/c]b', 'a` `b\n'],
  ])('imports %j as %j', (input, source) => {
    const result = importBbcode(input)
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
  })

  it('keeps one text node where the empty code stood', () => {
    expect(importBbcode('a[c][/c]b').tree.children).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: 'ab' }] }])
  })

  it.each(['a[c][/c]b', '[icode][/icode]', '[list][*]x[c][/c] y[/list]', '[table][tr][td]a[icode][/icode][/td][/tr][/table]'])(
    'matches the HTML route for %j', input => {
      expect(needsHtmlRoute(input, readItems(input))).toBe(false)
      const viaHtml = importHtml(bbcodeHtml(input), false, {}, false)
      const direct = importBbcodeItems(readItems(input))
      expect({ ...direct, diagnostics: withoutHtmlRanges(direct.diagnostics) })
        .toEqual({ ...viaHtml, diagnostics: withoutHtmlRanges(viaHtml.diagnostics) })
    })
})
