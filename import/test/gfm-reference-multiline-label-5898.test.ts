import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const gfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#5898: a reference definition label spanning lines in a container', () => {
  it('keys the definition without the container prefix', () => {
    expect(gfm('[x][foo bar]\n\n> [foo\n> bar]: /u\n')).toBe('[x][foo bar]\n\n>\n\n[foo bar]: /u\n')
    expect(gfm('[x][a b c]\n\n>> [a\n>>  b\n>> c]: /u\n')).toBe('[x][a b c]\n\n> >\n\n[a b c]: /u\n')
  })

  it('drops the container prefix and line indentation from a title spanning lines', () => {
    // C2-B-083: a definition title is one line, so the reference is the inline link of carve-js#5899.
    expect(gfm('[x][foo]\n\n> [foo]: /u "t\n>   u"\n')).toBe('[x](/u "t u")\n\n>\n')
    expect(gfm('[x][foo]\n\n[foo]: /u "t\n   u"\n')).toBe('[x](/u "t u")\n')
  })
})
