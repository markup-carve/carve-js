import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format, parse } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

describe('a pair whose content ends with its own braced opener (carve#8499)', () => {
  const ROWS: [string, string][] = [
    ['<p><em>{//</em></p>', '{/\\{///}'],
    ['<p><em>{/ x</em>}</p>', '{/\\{/ x/}}'],
    ['<p><em>{/</em>x</p>', '{/\\{//}x'],
    ['<p><em>{/{/</em>/}</p>', '{/\\{/\\{//}/}'],
    // The plain fallback escapes the marks here instead of bracing the pair (carve#8757).
    ['<p><em>{/{/</em>}/ A</p>', '/\\{\\/\\{\\//\\}\\/ A'],
    ['<p><em>{/</em>} c</p>', '/\\{\\//} c'],
  ]
  const STRONG = ROWS.map(([html, expected]): [string, string] => [
    html.replace(/<(\/?)em>|\//g, (_tag, close: string | undefined) => close === undefined ? '*' : `<${close}strong>`).replace('<*p>', '</p>'),
    expected.replaceAll('/', '*'),
  ])

  it.each([
    ...ROWS, ...STRONG,
    ['<ul><li><em>{/{/</em>}/ A</li></ul>', '- /\\{\\/\\{\\//\\}\\/ A'],
    ['<p><sup>{^{^</sup>^}</p>', '{^\\{^\\{^^}^}'],
    // An escaped brace of another mark took no closer, and a repair behind the pair with a cause of its own stays.
    ['<p><strong><em>{*x*}/</em>*} {*z</strong></p>', '{*{/\\{*x\\*}//}\\*} \\{*z*}'],
    ['<p><em><sup>{^{^</sup>/} {/z</em></p>', '{/{^\\{^\\{^^}\\/} \\{/z/}'],
    ['<p><strong><em>{//</em>?/}*} {*z</strong></p>', '{*{/\\{///}?/}\\*} \\{*z*}'],
    ['<p><em>{^z^}<strong>/}</strong></em>/ hi</p>', '{/\\{^z^}*\\/}*/}/ hi'],
    ['<p><sup><sup>{^{^</sup>^}</sup>?</p>', '{^{^\\{^\\{^^}\\^}^}?'],
    // A bare brace before the pair takes that closer, so its backslash stays.
    ['<p>{/<em>{/{/</em>/}</p>', '{/{/\\{/\\{//}\\/}'],
    // The first slash behind the pair would open an emphasis with the last one.
    ['<p># a <em>{/{/</em>/}x/}</p>', '\\# a {/\\{/\\{//}\\/}x/}'],
    ['<p># a <em>{/{/</em>/}<code>k</code>y/}</p>', '\\# a {/\\{/\\{//}\\/}`k`y/}'],
    ['<p># a <em>{/{/</em>/}<code>k</code>/}</p>', '\\# a {/\\{/\\{//}\\/}`k`/}'],
    ['<p># a <em>{/{/</em>/}<em>x</em>/}</p>', '\\# a {/\\{/\\{//}\\/}{/x/}/}'],
    ['<p># a <em>{/{/</em>/}<em>x/}</em></p>', '\\# a {/\\{/\\{//}\\/}{/x\\/}/}'],
    ['<p># a /<em>x</em><em>{/x{/</em>/}</p>', '\\# a /{/x/}{/\\{/x\\{//}\\/}'],
    ['<p># a /} <em>{/x{/</em>/}</p>', '\\# a /} {/\\{/x\\{//}\\/}'],
    ['<p><em>{/x{/</em>}/x/}x/ x</p>', '/\\{\\/x{//\\}\\/x/}x/ x'],
  ])('imports %j as %j', (html, expected) => {
    const { source } = importDocument(html, { from: 'html' })
    expect(source).toEqual(writtenAs(`${expected}\n`))
    expect(format(source)).toBe(source)
  })

  // The kind rescue reaches each of these only where its rounds still ask for that backslash (C2-W-088).
  it.each([
    '<p>{a="{/"} <em>{/{/</em>/x/}</p>',
    '<p>{a="{/"} <sup><sup>{^{^</sup>/^}z/}</sup></p>',
    '<p>{a="{/"} {/<em>{/{/</em>/}{a}</p>',
    '<p><em><em>{/{/</em>}{a="{/"}</em>/x/}</p>',
    '<blockquote><p>{a="{/"} <em>{/{/</em>/x/}</p><p><strong>{a="/"} /x</strong> <em>{/{/</em>/}x/}</p></blockquote>',
    '<p>{a=\'{/\'} {/<em>{/{/</em>/}{a}</p>',
    '<p>{a="{^"} <sup><em><sup>{^{^</sup>^}</em></sup></p>',
  ])('keeps the backslash behind the pair that %j needs', (html) => {
    expect(importDocument(html, { from: 'html' }).diagnostics).toEqual([])
  })

  it('C2-W-010: takes no more repair parses for more nested pairs', () => {
    const counts = [8, 64].map((times) => {
      const { source } = importDocument(`<p>${'<sup><sup>{^{^</sup>^}</sup>?'.repeat(times)}</p>`, { from: 'html' })
      return writeTreeWithStats(parse(source), undefined, 'plan', true).stats.parses
    })
    expect(counts[1]).toBe(counts[0])
  })
})
