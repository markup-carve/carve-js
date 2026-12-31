import { describe, expect, it } from 'vitest'
import { fix, fixEdits, lint, render } from '../public/index.ts'

const STRONG = 'markdown-strong-double-star'

/** The source, the fixed source, the strong fixes and the strong findings left. */
const SOURCES: Record<string, [string, string, number, number]> = {
  'before a word character': ['**car**s and **bus**\n', '{*car*}s and *bus*\n', 2, 0],
  'inside a word': ['foo**bar**baz\n', 'foo{*bar*}baz\n', 1, 0],
  'at the end of a word': ['foo**bar** baz\n', 'foo{*bar*} baz\n', 1, 0],
  'at the start of a word': ['foo **bar**baz\n', 'foo {*bar*}baz\n', 1, 0],
  'between digits': ['1**2**3\n', '1{*2*}3\n', 1, 0],
  'between non-ASCII letters': ['é**x**é 日**本**語\n', 'é{*x*}é 日{*本*}語\n', 2, 0],
  'between letters outside the BMP': ['\u{1d400}**x** **y**\u{1d400}\n', '\u{1d400}{*x*} {*y*}\u{1d400}\n', 2, 0],
  'beside a fix': ['**a** foo**b**c **d**\n', '*a* foo{*b*}c *d*\n', 3, 0],
  'several beside fixes': ['x**a** **b** y**c**z **d**\n**e**\n', 'x{*a*} *b* y{*c*}z *d*\n*e*\n', 5, 0],
  'with attributes': ['x**a**{.b} **c**{.d}\n', 'x{*a*}{.b} *c*{.d}\n', 2, 0],
  'around another fix': ['foo**a ~~b~~**c\n', 'foo{*a {~b~}*}c\n', 1, 0],
  'inside another fix': ['~~x**b**y~~ **c**\n', '{~x{*b*}y~} *c*\n', 2, 0],
  'next to punctuation': ['(**a**) -**b**- _**c**_\n', '(*a*) -*b*- _*c*_\n', 3, 0],
  'next to a strike': ['~~a~~**b**~~c~~\n', '{~a~}*b*{~c~}\n', 1, 0],
  'next to a code span': ['`x`**a**`y`\n', '`x`*a*`y`\n', 1, 0],
  'in a list, a quote and a table': [
    '- a**b**c\n- **d**\n\n> e**f**\n> **g**\n\n| h**i** | **j** |\n',
    '- a{*b*}c\n- *d*\n\n> e{*f*}\n> *g*\n\n| h{*i*} | *j* |\n', 6, 0],
  'where an open star would close at it': ['*x y-**(b)** **c**\n', '*x y-{*(b)*} *c*\n', 2, 0],
  'in neither form before a combining mark': ['**\u0301a** **b**\n', '**\u0301a** *b*\n', 1, 1],
  'in neither form in a word': ['x**\u0301a**y z**b**\n', 'x**\u0301a**y z{*b*}\n', 1, 1],
}

describe('the fix of a pair whose bare mark would not open or close (carve#8926)', () => {
  it.each(Object.entries(SOURCES))('writes the form that makes strong %s', (_name, [source, fixed, fixes, left]) => {
    const result = fix(source)
    expect(result.output).toBe(fixed)
    expect(result.applied[STRONG] ?? 0).toBe(fixes)
    expect(lint(fixed).filter(({ code }) => code === STRONG)).toHaveLength(left)
    expect(fix(fixed)).toEqual({ output: fixed, applied: {} })
  })

  it('renders the strong text of the source', () => {
    expect(render(fix('**car**s and **bus**\n').output)).toBe('<p><strong>car</strong>s and <strong>bus</strong></p>')
  })

  it('offers the braced form as the edits of one finding, and none where neither form holds', () => {
    const edits = (source: string): unknown => fixEdits(source, lint(source).find(({ code }) => code === STRONG)!)
    expect(edits('**car**s\n')).toEqual([
      { startOffset: 0, endOffset: 2, replacement: '{*' }, { startOffset: 5, endOffset: 7, replacement: '*}' }])
    expect(edits('*x y-**(b)**\n')).toEqual([
      { startOffset: 5, endOffset: 7, replacement: '{*' }, { startOffset: 10, endOffset: 12, replacement: '*}' }])
    expect(edits('**\u0301a**\n')).toBeNull()
  })

  it('writes the braced slash of the other rule that writes a bare mark', () => {
    const options = { rules: { 'djot-emphasis-underscore': 'on' } } as const
    expect(fix('/_a_/ _b_\n', options).output).toBe('/{/a/}/ /b/\n')
    expect(fix('_\u0301a_ _b_\n', options).output).toBe('_\u0301a_ /b/\n')
  })

  it('still braces a strike inside a word', () => {
    expect(fix('foo~~bar~~baz\n').output).toBe('foo{~bar~}baz\n')
  })

  it.each([
    ['inside words', 'a**b**c **d**\n\n'.repeat(300), 'a{*b*}c *d*\n\n'.repeat(300)],
    ['behind an open star', `*x${' -**(b)**'.repeat(300)} **c**\n`, `*x${' -{*(b)*}'.repeat(300)} *c*\n`],
    ['that fail in both forms', '**\u0301a** x**b**\n\n'.repeat(300), '**\u0301a** x{*b*}\n\n'.repeat(300)],
  ])('fixes many pairs %s in few rounds', (_name, source, fixed) => {
    expect(fix(source).output).toBe(fixed)
  })
})
