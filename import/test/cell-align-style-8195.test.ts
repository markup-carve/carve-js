// C2-M-040 (carve#8195): a cell style is read as declarations, and its alignment declarations give the alignment.
import { describe, expect, it } from 'vitest'
import { toMarkdown } from '../../src/export/index.ts'
import { importDocument } from '../src/index.ts'

const cellHtml = (style: string): string => `<table><tr><td style="${style}">a</td></tr></table>`
const imported = (html: string): { source: string, codes: string[] } => {
  const result = importDocument(html, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

describe('C2-M-040: cell alignment from any text-align or vertical-align declaration (carve#8195)', () => {
  it.each([
    ['text-align:right'],
    ['text-align: right'],
    ['text-align: right;'],
    ['TEXT-ALIGN : Right ;'],
    ['text-align: right !important'],
    ['text-align:left;text-align:right'],
    ['text-align:right !important; text-align:left'],
    [';;text-align:right;;'],
  ])('%j gives the alignment and leaves no style', style => {
    expect(imported(cellHtml(style))).toEqual({ source: '{aligns=right}\n| a |\n', codes: [] })
  })

  it.each([
    ['text-align:right; color:red', '|{style=color:red} a |'],
    ['color:red;text-align:right', '|{style=color:red} a |'],
    ['color: red ; TEXT-ALIGN:RIGHT; font-weight:bold', '|{style="color: red; font-weight:bold"} a |'],
    ['text-align:right; foo', '|{style=foo} a |'],
  ])('%j gives the alignment and keeps the other declarations as the style', (style, row) => {
    expect(imported(cellHtml(style))).toEqual({ source: `{aligns=right}\n${row}\n`, codes: [] })
  })

  it('a value outside the set gives no alignment and the style stays as written', () => {
    expect(imported(cellHtml('text-align: justify')).source).toBe('|{style="text-align: justify"} a |\n')
    expect(imported(cellHtml('text-align: justify; color:red')).source).toBe('|{style="text-align: justify; color:red"} a |\n')
    expect(imported(cellHtml('text-align:right; text-align:justify')).source)
      .toBe('|{style="text-align:right; text-align:justify"} a |\n')
  })

  it('vertical-align is read the same way, each axis on its own', () => {
    expect(imported(cellHtml('vertical-align:BOTTOM')).source).toBe('{valigns=bottom}\n| a |\n')
    expect(imported(cellHtml('text-align:center; vertical-align:sub')).source)
      .toBe('{aligns=center}\n|{style=vertical-align:sub} a |\n')
    expect(imported(cellHtml('text-align: right; vertical-align: top;')).source).toBe('{aligns=right valigns=top}\n| a |\n')
  })

  it('the declaration wins over the align attribute, which is dropped and reported', () => {
    expect(imported('<table><tr><td align="left" style="text-align:right">a</td></tr></table>'))
      .toEqual({ source: '{aligns=right}\n| a |\n', codes: ['import-attribute-dropped'] })
  })

  it('the style keeps its place among the other attributes', () => {
    expect(imported('<table><tr><td data-a="1" style="color:red;text-align:right" data-b="2">a</td></tr></table>').source)
      .toBe('{aligns=right}\n|{data-a=1 style=color:red data-b=2} a |\n')
  })

  it('the Markdown export keeps the alignment of a markdown-it header cell', () => {
    const result = importDocument('<table><thead><tr><th style="text-align:right">b</th></tr></thead>'
      + '<tbody><tr><td style="text-align:right">1</td></tr></tbody></table>', { from: 'html' })
    expect(result.source).toBe('|={>} b |\n| 1 |\n')
    expect(toMarkdown(result.tree).output).toBe('| b |\n| ---: |\n| 1 |\n')
  })
})
