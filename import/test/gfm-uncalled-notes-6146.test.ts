import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const imported = (input: string): string => importDocument(input, { from: 'gfm' }).source

// Expected outputs are carve-rs 0.1.14 `carve migrate --from markdown`.
const cases: [string, string][] = [
  ['- Para\n\t[^x]: fake\n\n\t  more\n', '- Para\n\n[^x]: fake\n\n  more\n'],
  ['- Para\n\t[^x]: fake\n\n\t\t  more\n', '- Para\n\n[^x]: fake\n\n  ```\n  more\n  ```\n'],
  ['> Q\n> [^x]: fake\n>\n> \t\tcode\n', '> Q\n\n[^x]: fake\n\n  code\n'],
  ['[^x]: ```\n[a]: /u\n\nX\n', 'X\n\n[^x]: ```\n  ```\n\n[a]: /u\n'],
  ['[^x]: ```\n', '[^x]: ```\n  ```\n'],
]

describe('carve-js#6145, carve-js#6146: GFM import of a note without a call', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected) => {
    expect(imported(input)).toBe(expected)
  })

  const hosts = [['', ''], ['- Para\n', '\t'], ['- Para\n', '  '], ['1. Para\n', '\t'], ['> Q\n', '>\t'], ['- a\n\t- b\n', '\t\t'],
    ['[^o]: Outer\n\n', '    ']] as const
  const bodies = ['fake\n\n\t  more', 'fake\n\n      more', '```', '```\n    x', '~~~ js\n    x\n\n    y', '-\ti\n\t-\tj',
    '<div>\n    hi', '| a |\n    |---|\n    | b |', 'see [^y] and [a]', '[^n]: inner']
  it('reads the note as it reads one with a call, in every container', () => {
    for (const [host, prefix] of hosts) for (const body of bodies) {
      const note = `[^x]: ${body}`.split('\n').map(line => line === '' ? prefix.trimEnd() : prefix + line).join('\n')
      const input = `${host}${note}\n[a]: /u\n`
      expect(imported(`Call[^x]\n\n${input}`).replace('Call[^x]\n\n', ''), JSON.stringify(input)).toBe(imported(input))
    }
  })

  it('keeps the opt-in dialects in the note', () => {
    expect(importDocument('[^x]: ==a==\n', { from: 'gfm', highlight: true }).source)
      .toBe(importDocument('Call[^x]\n\n[^x]: ==a==\n', { from: 'gfm', highlight: true }).source.replace('Call[^x]\n\n', ''))
  })
})
