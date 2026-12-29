// C2-W-088, C2-I-047: a star or slash directly behind a bare name cannot open, so a reported kind leaves it bare (carve#8963).
import { describe, expect, it } from 'vitest'
import { format } from '../src/index.ts'

describe('a delimiter directly behind a bare name', () => {
  it.each([
    ['the ticket input', 'g[^f][[w]]{,s,}{,s,}[s]{#i}\n1. @u*b*#tag{.c}![i](u)[^f]`c`\\*{.c}\n2. {.c}\\*^[note]x<https://a.b>^[note]\n'],
    ['a tag', '#b*`\\*c*\n'],
    ['a mention', '@b*[\\*c*\n'],
    ['a slash', '#b/`\\/c/\n'],
    ['an abbreviation', '*[HTML]: Hyper\n\nHTML*`\\*c*\n'],
  ])('takes no backslash: %s', (_name, source) => {
    expect(format(source)).toBe(source)
  })

  it('takes the backslash behind a symbol, which ends in punctuation', () => {
    const source = ':smile:\\*`\\*c*\n'
    expect(format(source)).toBe(source)
  })
})
