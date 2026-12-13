import { createRequire } from 'node:module'
import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

interface MarkdownTree { type: 'document' }

const { HtmlRenderer, Parser } = createRequire(import.meta.url)('commonmark') as {
  Parser: new () => { parse: (markdown: string) => MarkdownTree }
  HtmlRenderer: new () => { render: (tree: MarkdownTree) => string }
}

const marks = (html: string): string =>
  [...html.matchAll(/<(\/?)((?:em|strong))>/gu)].map(match => `${match[1]}${match[2]}`).join(' ')

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('a nested star mark at the edge of its enclosing mark (carve#8190)', () => {
  it.each([
    ['emphasis closing with strong', '*a /b/*', '**a *b***\n'],
    ['strong closing with emphasis', '/a *b*/', '*a **b***\n'],
    ['emphasis opening with strong', '*/a/ b*', '***a* b**\n'],
    ['strong opening with emphasis', '/*a* b/', '***a** b*\n'],
    ['punctuation inside', '*a, /b./*', '**a, *b.***\n'],
    ['both edges keep the element', '{*{/b/}*}', '**<em>b</em>**\n'],
    ['edge whitespace keeps the element', '{*a {/b/} *}', '**a <em>b</em>**\n'],
    ['smart quote beside', '*a "/b/"*', '**a “*b*”**\n'],
    ['smart quote at the edge', '*"/b/*', '**“*b***\n'],
    ['symbol that one reader counts as punctuation', '{*{/b/}.{/✅b/}*}', '***b*.<em>✅b</em>**\n'],
  ])('%s', (_name, source, expected) => {
    expect(markdown(source)).toBe(expected)
    expect(marks(new HtmlRenderer().render(new Parser().parse(expected)))).toBe(marks(render(source)))
  })

  it.each(['*a /b/*', '/a *b*/', '*/a/ b*', '/*a* b/', '*a, /b./*', '*"/b/*'])('%s round trips through GFM import', source => {
    const exported = markdown(source)
    expect(markdown(importDocument(exported, { from: 'gfm' }).source)).toBe(exported)
  })

  it('keeps the hierarchy in 5280 generated variants', () => {
    const sides = ['a', 'a ', 'a, ', '(', '"', 'a b ', '7 ', 'x(', ' ', '.', 'a✅']
    const words = ['b', 'b.', '(b)', 'b c', 'b_c', '✅b', 'b€', '«b»']
    const outsides = ['', ' z', 'z', '.', ' {/q/}']
    const containers = ['', '> ', '- ']
    const sources = ['*', '/'].flatMap(outer => sides.flatMap(side => words.flatMap(word => outsides.flatMap(outside =>
      containers.flatMap(container => [false, true].map(opening => {
        const nested = `{${outer === '*' ? '/' : '*'}${word}${outer === '*' ? '/' : '*'}}`
        const body = opening ? `${nested}${[...side].reverse().join('')}` : `${side}${nested}`
        return `${container}{${outer}${body}${outer}}${outside}`
      }))))))
    expect(sources).toHaveLength(5280)
    for (const source of sources) {
      const exported = markdown(source)
      const tree = marks(render(source))
      expect(marks(new HtmlRenderer().render(new Parser().parse(exported))), source).toBe(tree)
      expect(marks(new MarkdownIt({ html: true }).render(exported)), source).toBe(tree)
      // GFM import drops edge whitespace inside a mark, so the fixed point is the second export.
      const again = markdown(importDocument(exported, { from: 'gfm' }).source)
      expect(marks(new HtmlRenderer().render(new Parser().parse(again))), source).toBe(tree)
      expect(markdown(importDocument(again, { from: 'gfm' }).source), source).toBe(again)
    }
  })
})
