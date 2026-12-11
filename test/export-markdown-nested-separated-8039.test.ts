import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'
import rows from './fixtures/markdown-nested-separated-8039.json'
import punctuationRows from './fixtures/markdown-nested-punctuation-8057.json'

const { HtmlRenderer, Parser } = createRequire(import.meta.url)('commonmark') as {
  Parser: new () => { parse: (markdown: string) => unknown }
  HtmlRenderer: new () => { render: (tree: unknown) => string }
}

function htmlMarks(html: string): string {
  return [...html.matchAll(/<(\/?)((?:em|strong))>/gu)].map(match => `${match[1]}${match[2]}`).join(' ')
}

function markTree(markdown: string): string {
  return htmlMarks(new HtmlRenderer().render(new Parser().parse(markdown)))
}

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('separated nested Markdown star runs (carve#8039)', () => {
  it.each(rows)('writes $name as readable Markdown', ({ source, markdown: expected }) => {
    expect(markdown(source)).toBe(expected)
  })

  it.each(rows.filter(row => 'gfm' in row))('reads GFM underscores in $name', ({ gfm, markdown: expected }) => {
    expect(markdown(importDocument(gfm!, { from: 'gfm' }).source)).toBe(expected)
  })

  it('keeps the mark hierarchy across 1200 content, nesting and container variants', () => {
    const words = ['a', 'word', '7', 'alpha', 'q']
    const inners = ['b', 'b_c', 'x7', 'two', 'z']
    const containers = ['', '> ', '- ']
    const rights = ['c', 'd_e', '9', 'tail']
    for (let at = 0; at < 1200; at++) {
      const outer = at % 2 === 0 ? '*' : '/'
      const innerMark = outer === '*' ? '/' : '*'
      const left = words[Math.floor(at / 2) % words.length]!
      const inner = inners[Math.floor(at / 10) % inners.length]!
      const right = rights[Math.floor(at / 50) % rights.length]!
      const container = containers[Math.floor(at / 200) % containers.length]!
      const gap = Math.floor(at / 600) % 2 === 0 ? ' ' : '  '
      const source = `${container}{${outer}${left}${gap}{${innerMark}${inner}${innerMark}}${gap}${right}${outer}}`
      const tree = parse(source)
      expect(markTree(toMarkdown(tree).output), source).toBe(htmlMarks(render(source)))
    }
  })
})

describe('punctuation around nested Markdown star runs (carve#8057)', () => {
  it.each(punctuationRows)('exports $name as star delimiters', ({ source, gfm, markdown: expected }) => {
    expect(markdown(source)).toBe(expected)
    expect(markdown(importDocument(gfm, { from: 'gfm' }).source)).toBe(expected)
  })

  it('keeps the HTML boundary when neighboring controls disappear during export', () => {
    expect(markdown('{*\u007f{/b/}\u007f*}')).toBe('**<em>b</em>**\n')
  })

  it('round trips 1200 punctuation, nesting and container variants byte for byte through GFM import', () => {
    const lefts = [' ', ' (', ', ', ' "', ': ']
    const rights = [', ', ') ', '. ', ': ', '" ']
    const containers = ['', '> ', '- ']
    const words = ['b', 'b_c', '7', 'word']
    for (let at = 0; at < 1200; at++) {
      const outer = at % 2 === 0 ? '*' : '**'
      const inner = outer === '*' ? '**' : '*'
      const left = lefts[Math.floor(at / 2) % lefts.length]!
      const right = rights[Math.floor(at / 10) % rights.length]!
      const container = containers[Math.floor(at / 50) % containers.length]!
      const word = words[Math.floor(at / 150) % words.length]!
      const tail = Math.floor(at / 600) === 0 ? '' : '!'
      const source = `${container}${outer}a${left}${inner}${word}${inner}${right}c${outer}${tail}`
      const imported = importDocument(source, { from: 'gfm' }).source
      const exported = markdown(imported)
      const readBack = importDocument(exported, { from: 'gfm' }).source
      expect(markdown(readBack), source).toBe(exported)
      expect(markTree(exported), source).toBe(htmlMarks(render(imported)))
    }
  })
})
