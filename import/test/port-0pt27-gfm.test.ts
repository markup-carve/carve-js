import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { CarveOptionError } from '../../src/options.ts'
import { importDocument } from '../src/index.ts'

describe('0.1 GFM importer compatibility ports', () => {
  // Port of 0.1.17 test/markdown-migrate.test.ts, dialect assertions.
  it('carve#7029: highlight and superscript are independent opt-in dialects', () => {
    expect(importDocument('a ==hot== word', { from: 'gfm' }).source).toBe('a ==hot== word\n')
    expect(importDocument('x^2^ end', { from: 'gfm' }).source).toBe('x^2^ end\n')
    expect(importDocument('a ==hot== word', { from: 'gfm', highlight: true }).source).toBe('a {=hot=} word\n')
    expect(importDocument('x^2^ end', { from: 'gfm', superscript: true }).source).toBe('x{^2^} end\n')
    expect(importDocument('a [^x] b [^y]', { from: 'gfm', superscript: true }).source)
      .toBe('a \\[^x] b \\[^y]\n')
    expect(importDocument('`==hot==`', { from: 'gfm', highlight: true }).source).toBe('`==hot==`\n')
    for (const from of ['djot', 'html', 'bbcode'] as const) {
      expect(() => importDocument('x', { from, highlight: true })).toThrow(CarveOptionError)
      expect(() => importDocument('x', { from, superscript: true })).toThrow(CarveOptionError)
    }
  })

  // Port of 0.1.17 test/markdown-table-backslash-runs.test.ts.
  it('carve#7101: a table consumes one slash at even and odd run lengths', () => {
    for (let count = 1; count <= 6; count++) {
      const input = `| x${'\\'.repeat(count)}|y | z |\n|---|---|\n`
      const old = '\\'.repeat(count % 2 === 0 ? count - 1 : count)
      expect(importDocument(input, { from: 'gfm' }).source, input).toBe(`|= x${old}|y |= z |\n`)
    }
    expect(importDocument('| `x\\\\|y` | z |\n|---|---|\n', { from: 'gfm' }).source)
      .toBe('|= `x\\|y` |= z |\n')
    const link = importDocument('| [l](https://e.com/a\\\\|b) | z |\n|---|---|\n', { from: 'gfm' })
    expect(link.source).toBe('|= [l](https://e.com/a%7Cb) |= z |\n')
    const bare = importDocument('| https://e.com/a\\\\|b | z |\n|---|---|\n', { from: 'gfm' })
    expect(render(bare.source)).toContain('href="https://e.com/a\\%7Cb"')
  })

  // Port of 0.1.17 test/markdown-autolink-escapes.test.ts.
  it('carve#7113: an escaped plus keeps the email link and literal brackets', () => {
    const input = '<foo\\+@bar.example.com>'
    const source = '<[foo+\\@bar.example.com](mailto:foo+@bar.example.com)>\n'
    expect(importDocument(input, { from: 'gfm' }).source).toBe(source)
    expect(render(source)).toBe('<p>&lt;<a href="mailto:foo+@bar.example.com">foo+@bar.example.com</a>&gt;</p>')
    expect(importDocument(`\`${input}\``, { from: 'gfm' }).source).toBe(`\`${input}\`\n`)
    expect(render(importDocument(`[${input}](https://x.test)`, { from: 'gfm' }).source))
      .toBe('<p><a href="https://x.test">&lt;foo+@bar.example.com&gt;</a></p>')
    expect(render(importDocument(`![${input}](/x)`, { from: 'gfm' }).source))
      .toBe('<img src="/x" alt="&lt;foo+@bar.example.com&gt;">')
  })

  it('carve#7113: the email literal links with every escaped plus, with or without brackets', () => {
    for (const [input, source] of [
      ['foo\\+@bar.example.com', '[foo+\\@bar.example.com](mailto:foo+@bar.example.com)\n'],
      ['<x\\+y\\+z@bar.example.com>', '<[x+y+z@bar.example.com](mailto:x+y+z@bar.example.com)>\n'],
      ['<<foo\\+@bar.example.com>', '<<[foo+\\@bar.example.com](mailto:foo+@bar.example.com)>\n'],
      ['<foo\\+@bar>', '<foo+\\@bar>\n'],
    ] as const) expect(importDocument(input, { from: 'gfm' }).source, input).toBe(source)
  })

  it('opt-in dialects and definitions keep authored destinations', () => {
    expect(importDocument('[x](/ü.png) ==a==', { from: 'gfm', highlight: true }).source).toBe('[x](/ü.png) {=a=}\n')
    expect(importDocument('[x](/ü.png)', { from: 'gfm', superscript: true }).source).toBe('[x](/ü.png)\n')
    expect(importDocument('[l](<ü x>)', { from: 'gfm' }).source).toBe('[l](ü%20x)\n')
    expect(render(importDocument('[l][r]\n\n[r]: <a x>', { from: 'gfm' }).source)).toBe('<p><a href="a%20x">l</a></p>')
  })

  // Port of 0.1.17 test/markdown-import-quote-depth.test.ts.
  it('carve#7114: excess GFM quote marks become paragraph text at the depth cap', () => {
    const plain = importDocument(`${'>'.repeat(201)} x`, { from: 'gfm' })
    expect(plain.source).toBe(`${'> '.repeat(200)}> x\n`)
    const listed = importDocument(`- ${'>'.repeat(199)} x`, { from: 'gfm' })
    expect(listed.source).toContain('> x\n')
  })

  // Port of 0.1.17 test/a-markdown-destination-keeps-non-ascii.test.ts and
  // 0.1.14 src/markdown_import/destination_encoding_tests.rs.
  it('carve#7043: authored link destinations keep Unicode, punctuation and percent spelling', () => {
    for (const [input, source] of [
      ['[x](<é/中?q=a&b=c>)', '[x](é/中?q=a&b=c)\n'],
      ['[x](/ü[x].png?q=ö#über)', '[x](/ü[x].png?q=ö#über)\n'],
      ['[x](a%zz)', '[x](a%zz)\n'],
      ['[x](/%C3%BC)', '[x](/%C3%BC)\n'],
      ['[u]( "t")', '[u]("t")\n'],
      ['![x](/ü.png)', '![x](/ü.png)\n'],
      ['[x](a(b)ü)', '[x](a(b)ü)\n'],
      ['[x](a(b(c))ü) [y](/ö)', '[x](a(b(c))ü) [y](/ö)\n'],
    ] as const) expect(importDocument(input, { from: 'gfm' }).source, input).toBe(source)
    expect(render(importDocument('[x][r]\n\n[r]: /ü[x].png', { from: 'gfm' }).source))
      .toContain('href="/ü[x].png"')
    expect(render(importDocument('<https://bücher.de/ö>', { from: 'gfm' }).source))
      .toContain('href="https://bücher.de/ö"')
  })
})
