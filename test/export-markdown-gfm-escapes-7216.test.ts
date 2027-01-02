import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output
const readGfm = (output: string): string => render(importDocument(output, { from: 'gfm' }).source)

function checkReadback(source: string): void {
  expect(readGfm(markdown(source)), source).toBe(render(source))
}

describe('GFM escapes in Markdown export (carve#7216)', () => {
  it('writes the reported examples', () => {
    expect(markdown('|= `a\\|b` |= z |')).toBe('| <code>a&#92;&#124;b</code> | z |\n| --- | --- |\n')
    expect(markdown('/x/_y\nz_ w')).toBe('*x*\\_y\nz\\_ w\n')
    checkReadback('|= `a\\|b` |= z |')
    checkReadback('/x/_y\nz_ w')
  })

  it.each([
    '|= a\\|b |= z |',
    '|= /a\\|b/ |= z |',
    '|= `a\\|b` /x/ |= z |',
    '> /x/_y\n> z_ w',
  ])('keeps neighboring cell inlines and quote context for %j', (source) => {
    checkReadback(source)
  })

  it('preserves GFM readback for 1000 table and underscore variants', () => {
    const left = ['a', 'word', '3', 'é', 'x_', 'x*', 'x~', 'x.', 'q!', 'long']
    const right = ['b', 'tail', '4', 'é', '_x', '*x', '~x', '.x', '!q', 'end']
    const tableCells = [
      (value: string): string => `|= \`${value}\` |= z |`,
      (value: string): string => `|= z |= \`${value}\` |`,
      (value: string): string => `|= h |= z |\n| \`${value}\` | q |`,
      (value: string): string => `|= h |= z |\n| q | \`${value}\` |`,
      (value: string): string => `|= h |= z |= q |\n| q | \`${value}\` | r |`,
    ]
    const underscoreTexts = [
      (a: string, b: string): string => `/x/_${a}\n${b}_ w`,
      (a: string, b: string): string => `lead /x/_${a}\n${b}_ w`,
      (a: string, b: string): string => `/x/_${a}\n${b}_ w tail`,
      (a: string, b: string): string => `{*x*}_${a}\n${b}_ w`,
      (a: string, b: string): string => `> /x/_${a}\n> ${b}_ w`,
    ]
    let checked = 0
    for (const a of left) for (const b of right) {
      for (const cell of tableCells) {
        checkReadback(cell(`${a}\\|${b}`))
        checked++
      }
      for (const text of underscoreTexts) {
        checkReadback(text(a, b))
        checked++
      }
    }
    expect(checked).toBe(1000)
  })
})

describe('inlines that other readers of GFM split or join', () => {
  it.each([
    ['|= R |= M |\n| `a\\|b` | c |', '| R | M |\n| --- | --- |\n| <code>a&#92;&#124;b</code> | c |\n'],
    ['See [use !`[id]` in](g.md).', 'See [use \\[id\\] in](g.md).\n'],
    ['P `A`{.key}`B`{.key}.', 'P `A`<code>B</code>.\n'],
    ['P `a`[]{.x}{%c%}[[`b`]{.x}]{.y}', 'P `a`<code>b</code>\n'],
    ['P \\``C`', 'P \\``C`\n'],
    ['C [*old*]{.old}[*new*]{.new}.', 'C **old**<strong>new</strong>.\n'],
    ['*a*[*b* c]{.x}[{-d-}]{.y}{-e-}', '**a**<strong>b</strong> c~~d~~<del class="critic-delete">e</del>\n'],
    ['a[*"b"*]{.x}', 'a<strong>“b”</strong>\n'],
  ])('keeps the inlines of %j', (source, written) => {
    expect(markdown(source)).toBe(written)
  })

  it('reads its own code elements back as code', () => {
    checkReadback('|= R |= M |\n| `a\\|b` `x \\| y` | c |')
    checkReadback('|= `X` |= `a@b\\|c` |\n| `a\\\\|b` | `X` `a\\|b` |')
    expect(importDocument('| <code>X</code> | `a\\\\|b` |\n|-|-|\n', { from: 'gfm' }).source).toBe('|= `X` |= `a\\|b` |\n')
    checkReadback('|= `a\\|b` |= `c\f\\|d` |')
    for (const raw of ['\\<code>x</code>', '<code>x<!---->y</code>', '<code><!----></code>']) {
      expect(importDocument(`${raw}\n`, { from: 'gfm' }).source).toContain('`</code>`{=html}')
    }
    expect(importDocument('<code>x</code><br>\n', { from: 'gfm' }).source).toBe('`x`{%%}`<br>`{=html}\n')
    expect(importDocument('<code>x^2^</code> <code>x<br></code> <code></code>\n', { from: 'gfm', superscript: true }).source)
      .toBe('`<code>`{=html}x{^2^}`</code>`{=html} `<code>`{=html}x`<br>`{=html}`</code>`{=html} `<code>`{=html}`</code>`{=html}\n')
  })

  it('writes a formula as it is, and never as a tag', () => {
    expect(markdown('$`x < y` $`a & b` $`a<b c>d`')).toBe('$x < y$ $a & b$ $a<{}b c>d$\n')
    expect(importDocument('$x < y$ $a & b$\n', { from: 'gfm', math: true }).source).toBe('$`x < y` $`a & b`\n')
    expect(markdown('$`a\n> b\n- c\n-d`')).toBe('$a > b - c\n-d$\n')
    const tree = JSON.parse(JSON.stringify(parse('$`xQ`')).replaceAll('xQ', String.raw`x\n\n* y`)) as ReturnType<typeof parse>
    expect(toMarkdown(tree).output).toBe('$x * y$\n')
    expect(markdown('$`a % b\n> c\n> d`')).toBe('$a % b\n{}> c > d$\n')
  })
})
