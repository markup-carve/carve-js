import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'

const html = (source: string): string => render(source)

describe('C2-I-015: the index of backtick runs behind an unclosed one (#7054)', () => {
  it.each([
    ['^[a ^[b] `c`] ``d', '<code>c</code>'],
    ['^[a ^[b] ``c`` `d`] ```e', '<code>c</code>'],
  ])('finds the closers in front of it in a later pass of %j', (source, code) => {
    expect(html(source)).toContain(code)
  })

  it('reads the closers behind it', () => {
    const out = html('``` a `b` ``c`` d')
    expect(out).toContain('<code>b</code>')
    expect(out).toContain('<code>c</code>')
  })
})
