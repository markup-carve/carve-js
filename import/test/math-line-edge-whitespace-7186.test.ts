import { describe, expect, it } from 'vitest'
import { parse } from '../../src/index.ts'
import { importDocument, type ImportOptions } from '../src/index.ts'

const mathml = '<p><math display="block"><semantics><mi>x</mi>' +
  '<annotation encoding="application/x-tex">a\n  b</annotation></semantics></math></p>'
const options = (from: 'markdown' | 'gfm' | 'html'): ImportOptions => from === 'html' ? { from } : { from, math: true }

// Expected of carve#7186 (C2-M-117): spaces and tabs at a line edge of a math value are dropped and reported as a hint.
describe('carve#7186: whitespace at a line edge of a math value', () => {
  const aligned = '$$`\\begin{aligned}\na &= b\n\\end{aligned}`\n'
  const cases = [
    ['gfm', '$$\n\\begin{aligned}\n  a &= b\n\\end{aligned}\n$$\n', aligned],
    ['markdown', '$$\n\\begin{aligned}\n  a &= b\n\\end{aligned}\n$$\n', aligned],
    ['html', '<p><span class="math display">\\[\\begin{aligned}\n  a &= b\n\\end{aligned}\\]</span></p>', aligned],
    ['html', '<p><span class="math display">\\[a \nb\\]</span></p>', '$$`a\nb`\n'],
    ['html', '<p>x <span class="math inline">\\(a\n\tb\\)</span> y</p>', 'x $`a\nb` y\n'],
    ['html', mathml, '$$`a\nb`\n'],
  ] as const

  it.each(cases)('%s %j imports without a loss', (from, input, source) => {
    const result = importDocument(input, options(from))
    expect(result.source).toBe(source)
    expect(result.diagnostics.filter(d => d.channel === 'render-loss' && d.severity !== 'hint')).toEqual([])
    if (from === 'html') expect(result.diagnostics.map(d => d.code)).toEqual(['import-whitespace-normalized'])
    expect(parse(result.source, { positions: false }).children).toEqual(result.document.children)
  })

  it.each([
    ['a\\ \nb', 'a\\ \nb', false],
    ['a\\  \nb', 'a\\ \nb', true],
    ['a\\\\ \nb', 'a\\\\\nb', true],
  ])('keeps a space a backslash escapes before a line feed: %j', (formula, value, reported) => {
    const result = importDocument(`<p><span class="math display">\\[${formula}\\]</span></p>`, { from: 'html' })
    expect(result.document.children[0]).toMatchObject({ children: [{ type: 'math', value }] })
    expect(result.diagnostics.map(d => d.code)).toEqual(reported ? ['import-whitespace-normalized'] : [])
    expect(parse(result.source, { positions: false }).children).toEqual(result.document.children)
  })

  it('keeps spaces at the ends of the value', () => {
    const result = importDocument('<p><span class="math display">\\[ a\nb \\]</span></p>', { from: 'html' })
    expect(result.document.children[0]).toMatchObject({ children: [{ type: 'math', value: ' a\nb ' }] })
    expect(result.diagnostics).toEqual([])
  })
})
