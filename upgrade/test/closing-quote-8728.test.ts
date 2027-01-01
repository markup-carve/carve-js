// carve#8728: 0.1 opened every straight quote behind `:` or `=`; 0.2 closes some of them (C2-I-104).
import { describe, expect, it } from 'vitest'
import { canWriteUpgrade, upgrade } from '../src/index.ts'

const rewrites: [string, string][] = [
  ['"Note:" before\n', '"Note:“ before\n'],
  ['"Note:", he said\n', '"Note:“, he said\n'],
  ['("Tip:")\n', '("Tip:“)\n'],
  ['*"a:"* and "b="\n', '*"a:“* and "b=“\n'],
  ['"a:"...\n', '"a:“...\n'],
  ['"a:"\\, b\n', '"a:“\\, b\n'],
  ['"a:"\nb\n', '"a:“\nb\n'],
  ['a\\:" b\n', 'a\\:“ b\n'],
  ['a:{%a%}" b c:{%b%}" d e:{%c%}"f\n', 'a:{%a%}“ b c:{%b%}“ d e:{%c%}"f\n'],
  ['[a:" b="][] [other][a:" b="]\n\n[a:" b="]: /u\n', '[a:“ b=“][a:" b="] [other][a:" b="]\n\n[a:" b="]: /u\n'],
  ['[*a:"*][]{.hi}\n\n[*a:"*]: /u\n', '[*a:“*][*a:"*]{.hi}\n\n[*a:"*]: /u\n'],
]

describe('U-451 writes the opening glyph for a quote that 0.2 closes', () => {
  it.each(rewrites)('%j becomes %j and keeps the 0.1 HTML', (source, output) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect([...new Set(result.records.map((record) => record.entry))]).toEqual(['U-451'])
    expect(canWriteUpgrade(result)).toBe(true)
  })

  it('keeps the demoted single quote of 0.1 beside it', () => {
    const result = upgrade("Write 'Tip:' instead.\n")
    expect(result.output).toBe('Write ’Tip:‘ instead.\n')
    expect(result.check).toBe('pass')
    expect(result.records.map((record) => record.entry).sort()).toEqual(['U-071', 'U-451'])
  })

  it('keeps the glyph in a paragraph that is written with braced spans', () => {
    const result = upgrade('see lib/*.js and src/*foo*/bar\n b *////*{t="*/"}\n')
    expect(result.output).toBe('see lib\\/{*.js and src\\/\\*foo*}{/bar\n b \\*/}\\/\\/\\/{*\\{t\\=“*}\\/“\\}\n')
    expect(result.check).toBe('pass')
    expect(canWriteUpgrade(result)).toBe(true)
  })

  it.each(['', '{.hi}', '{title="][]"}'])('keeps the key of a collapsed reference with %j that a later pass writes', (attributes) => {
    const result = upgrade(`see lib/*.js and src/*foo*/bar\n "a:" before\n\n[^n]: *note* [a:"][]${attributes}\n\n[a:"]: /u\n`)
    expect(result.output).toContain(`[a:“][a:"]${attributes}`)
    expect(result.check).toBe('pass')
  })

  it.each(['key:"value" and a="b"\n', 'key:"*value*"\n', 'key:"`code`"\n', '\'He said "Note:"\'\n', "key:'90s\n",
    'path="./data", ext=".crv" and sep=",".\n', "a='.b' c='\\\\.d'\n"])(
    'leaves %j, which reads the same in both versions', (source) => {
      const result = upgrade(source)
      expect(result.output).toBe(source)
      expect(result.records).toEqual([])
    })
})
