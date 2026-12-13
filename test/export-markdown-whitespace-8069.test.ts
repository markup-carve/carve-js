import { createRequire } from 'node:module'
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

const commonMarks = (text: string): string => marks(new HtmlRenderer().render(new Parser().parse(text)))

/** GFM import drops edge whitespace inside a mark; carve#8190 exports that tree with delimiters. */
const reimported = (exported: string): string => markdown(importDocument(exported, { from: 'gfm' }).source)

describe('whitespace around nested Markdown stars (carve#8069)', () => {
  it.each([
    ['strong outside emphasis', '{* {/b/} *}', '**<em>b</em>**\n'],
    ['emphasis outside strong', '{/ {*b*} /}', '***b***\n'],
    ['left whitespace only', '{* {/b/} c*}', '**<em>b</em> c**\n'],
    ['right whitespace only', '{*a {/b/} *}', '**a <em>b</em>**\n'],
  ])('%s keeps the hierarchy', (_name, source, expected) => {
    expect(markdown(source)).toBe(expected)
    const again = reimported(expected)
    expect(commonMarks(again)).toBe(marks(render(source)))
    expect(reimported(again)).toBe(again)
  })

  it('round trips 2000 whitespace, punctuation, letter, nesting and container variants', () => {
    const lefts = [' ', '  ', '\u00a0', '\u3000', 'a ', 'a, ', '( ', 'a(', 'x']
    const rights = [' ', '  ', '\u2003', '\u3000', ' c', ', c', ' )', ')c', 'y']
    const words = ['b', 'word', '7', 'b_c', 'alpha']
    const containers = ['', '> ', '- ']
    for (let at = 0; at < 2000; at++) {
      const outer = at % 2 === 0 ? '*' : '/'
      const inner = outer === '*' ? '/' : '*'
      const left = lefts[Math.floor(at / 2) % lefts.length]!
      const right = rights[Math.floor(at / 18) % rights.length]!
      const word = words[Math.floor(at / 162) % words.length]!
      const container = containers[Math.floor(at / 810) % containers.length]!
      const source = `${container}{${outer}${left}{${inner}${word}${inner}}${right}${outer}}`
      const exported = markdown(source)
      const again = reimported(exported)
      expect(commonMarks(again), source).toBe(marks(render(source)))
      expect(reimported(again), source).toBe(again)
      expect(commonMarks(exported), source).toBe(marks(render(source)))
    }
  })
})
