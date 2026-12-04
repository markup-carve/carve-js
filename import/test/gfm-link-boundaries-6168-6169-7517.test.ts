import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const imported = (input: string, from: 'markdown' | 'gfm'): string => importDocument(input, { from }).source

describe('authored link boundaries on Markdown import', () => {
  it('keeps an angle autolink as text of its outer link in either dialect', () => {
    for (const from of ['markdown', 'gfm'] as const) {
      expect(imported('[t <https://a.b/c> u](/v)', from)).toBe('[t https://a.b/c u](/v)\n')
      expect(imported('[x <a@b.c> y](/v)', from)).toBe('[x a@b.c y](/v)\n')
      expect(imported('![x <https://a.b/c> y](/v)', from)).toBe('![x https://a.b/c y](/v)\n')
    }
  })

  it('keeps an escaped punctuation mark and bracket in a bare GFM URL', () => {
    expect(imported('https://a.b/x\\*](yz', 'gfm'))
      .toBe('[https://a.b/x\\\\*\\](yz](https://a.b/x\\*%5D\\(yz)\n')
    expect(imported('https://a.b/x\\*y', 'gfm'))
      .toBe('[https://a.b/x\\\\*y](https://a.b/x\\*y)\n')
  })

  it('includes the scheme in bare mailto links', () => {
    expect(imported('see mailto:a@b.c now', 'gfm')).toBe('see [mailto:a@b.c](mailto:a@b.c) now\n')
    expect(imported('mailto:a@b.c', 'gfm')).toBe('[mailto:a@b.c](mailto:a@b.c)\n')
    expect(imported('see a@b.c now', 'gfm')).toBe('see [a@b.c](mailto:a@b.c) now\n')
    expect(imported('mailto:a\\.b@c.d', 'gfm')).toBe('[mailto:a.b@c.d](mailto:a.b@c.d)\n')
    expect(imported('mailto:a\\+b@c.d', 'gfm')).toBe('[mailto:a+b@c.d](mailto:a+b@c.d)\n')
    expect(imported('MAILTO:a@b.c', 'gfm')).toBe('MAILTO:[a@b.c](mailto:a@b.c)\n')
    expect(imported('_mailto:a@b.c', 'gfm')).toBe('_mailto:[a@b.c](mailto:a@b.c)\n')
    expect(imported('_mailto:a\\+b@c.d', 'gfm')).toBe('_mailto:[a+b@c.d](mailto:a+b@c.d)\n')
    expect(imported('x\\* mailto:a\\.b@c.d', 'gfm'))
      .toBe('x* [mailto:a.b@c.d](mailto:a.b@c.d)\n')
    expect(imported('| mailto:a@b.c | z\\\\|w |\n|---|---|\n', 'gfm'))
      .toBe('|= [mailto:a@b.c](mailto:a@b.c) |= z\\|w |\n')
  })
})
