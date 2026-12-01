import { createRequire } from 'node:module'
import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output
const readGfm = (value: string): string =>
  micromark(value, { allowDangerousHtml: true, extensions: [gfm()], htmlExtensions: [gfmHtml()] })
const markTree = (html: string): string =>
  [...html.matchAll(/<\/?(?:em|strong)>/gu)].map((match) => match[0]).join('')
const require = createRequire(import.meta.url)
const { Parser, HtmlRenderer } = require('commonmark') as {
  Parser: new () => { parse: (markdown: string) => unknown }
  HtmlRenderer: new () => { render: (tree: unknown) => string }
}
const MarkdownIt = require('markdown-it') as new (options: { html: boolean }) => { render: (markdown: string) => string }

describe('intraword combined emphasis (carve#7215)', () => {
  it('restores the representable 0.1 export spelling', () => {
    expect(markdown('a{/*y*/}b')).toBe('a***y***b\n')
    expect(readGfm(markdown('a{/*y*/}b')).trim()).toBe(render('a{/*y*/}b'))
    expect(render(importDocument('a***y***b\n', { from: 'gfm' }).source)).toBe(render('a{/*y*/}b'))
  })

  it('preserves the element tree in 1000 neighboring text and content variants', () => {
    const before = ['a', 'word', '3', 'é', 'x_', 'x.', 'x!', 'x ', '(', 'q/r']
    const after = ['b', 'word', '4', 'é', '_x', '.x', '!x', ' x', ')', 'r/q']
    const content = ['y', 'long', '42', 'é', 'a b', 'x!', '(q)', 'q?r', 'x_2', 'one two']
    const parser = new Parser()
    const renderer = new HtmlRenderer()
    const markdownIt = new MarkdownIt({ html: true })
    let checked = 0
    for (const left of before) {
      for (const right of after) {
        for (const inner of content) {
          const source = `${left}{/*${inner}*/}${right}`
          const output = markdown(source)
          const expected = render(source)
          expect(readGfm(output).trim(), source).toBe(expected)
          expect(renderer.render(parser.parse(output)).trim(), source).toBe(expected)
          expect(markdownIt.render(output).trim(), source).toBe(expected)
          checked++
        }
      }
    }
    expect(checked).toBe(1000)
  })

  it('keeps separate strong children unambiguous in CommonMark and markdown-it', () => {
    const source = 'a{/{*x*}y{*z*}/}b'
    const output = markdown(source)
    const expected = render(source)
    expect(readGfm(output).trim()).toBe(expected)
    expect(new HtmlRenderer().render(new Parser().parse(output)).trim()).toBe(expected)
    expect(new MarkdownIt({ html: true }).render(output).trim()).toBe(expected)
  })

  it.each([
    '# a{/*y*/}b',
    '> a{/*y*/}b',
    '- a{/*y*/}b',
    'a{/*y*/}b and c{/*z*/}d',
    'a{/*y*/}b{/q/}',
    '{/outer {/*y*/}b/}',
    'a{/{*x*}y{*z*}/}b',
    'a{/{*x*}y/}b',
    'a{/x{*y*}/}b',
    'a{/{*x*}{*z*}/}b',
  ])('keeps nesting, containers and siblings for %j', (source) => {
    expect(markTree(readGfm(markdown(source))), source).toBe(markTree(render(source)))
  })
})
