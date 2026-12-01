// carve#7287: the leaf extension line on the surfaces the first implementation left out.
import { describe, expect, it } from 'vitest'
import { decodeTree, encodeTree, format, parse, write } from '../src/index.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { lint } from '../lint/lint.ts'

describe('the leaf extension line beyond its first implementation', () => {
  it('counts the brackets of a code span in the label as the line shape does (C2-B-238)', () => {
    for (const source of ['::a[[`x]`]\n', '::a[`[`]\n', '::a[[`x]`]{.c}\n', '- ::a[x [`]`]\n']) {
      expect(format(source)).toBe(source)
      expect(write(parse(source))).toBe(source)
    }
  })

  it('still escapes the text brackets the shape would count', () => {
    for (const source of ['::a[x\\]]\n', '::a[\\[x]\n', '::a[[x]]\n', '::a[x\\]y\\[z]\n']) expect(format(source)).toBe(source)
  })

  it('exports the label as a paragraph instead of dropping it', () => {
    const tree = parse('::a[x *y*]\n\n::b[]\n')
    expect(toMarkdown(tree).output).toBe('x **y**\n')
    expect(toPlainText(tree).output).toBe('x y\n')
    expect(toAnsi(tree).output).toContain('x ')
  })

  it('lints the inline content of its label', () => {
    expect(lint('::a[see [^n]]\n').map((entry) => entry.code)).toContain('unresolved-footnote')
  })

  it('reads back a tree whose label nests to the inline depth cap (C2-A-171)', () => {
    const source = `::a[${'{*'.repeat(200)}x${'*}'.repeat(200)}]\n`
    expect(() => decodeTree(encodeTree(parse(source)))).not.toThrow()
  })
})
