import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { type Inline } from '../src/ast.ts'
import { toMarkdown } from '../src/export/index.ts'

const { HtmlRenderer, Parser } = createRequire(import.meta.url)('commonmark') as {
  Parser: new () => { parse: (markdown: string) => unknown }
  HtmlRenderer: new () => { render: (tree: unknown) => string }
}

function markTree(markdown: string): string {
  const html = new HtmlRenderer().render(new Parser().parse(markdown))
  return [...html.matchAll(/<(\/?)((?:em|strong))>/gu)]
    .map((match) => `${match[1] === '' ? '+' : '-'}${match[2] === 'em' ? 'emph' : 'strong'}`).join(' ')
}

function sourceMarks(nodes: readonly Inline[]): string {
  const marks: string[] = []
  for (const node of nodes) {
    if (node.type === 'emphasis' || node.type === 'strong') {
      const name = node.type === 'emphasis' ? 'emph' : 'strong'
      marks.push(`+${name}`, sourceMarks(node.children), `-${name}`)
    }
  }
  return marks.filter(Boolean).join(' ')
}

describe('0.1 nested Markdown marks (carve#7048)', () => {
  // Port of tests/TestCase/Renderer/MarkdownNestedEmphasisTest.php::testMarkdownPreservesNestedEmphasis (carve#7048).
  it('keeps the authored hierarchy of nested strong and emphasis', () => {
    const source = '{*{/{/x/}/}*}'
    const tree = parse(source)
    const markdown = toMarkdown(tree).output
    expect(markdown).toBe('**<em>*x*</em>**\n')
    expect(markTree(markdown)).toBe(sourceMarks((tree.children[0] as { children: Inline[] }).children))
  })

  it('keeps nested mark hierarchy across 500 nearby shapes', () => {
    const marks = ['*', '/', '/', '*', '/']
    const words = ['x', 'word', 'two words', 'alpha', '42']
    let variants = 0
    for (let depth = 2; depth <= 5; depth++) {
      for (let mask = 0; mask < 25; mask++) {
        for (const word of words) {
          const chain = Array.from({ length: depth }, (_, at) => marks[(mask + at * 2) % marks.length]!)
          const prefix = mask % 2 === 0 ? 'a ' : ''
          const suffix = mask % 3 === 0 ? ' z' : ''
          const source = prefix + chain.map((mark) => `{${mark}`).join('') + `${word}${mask}`
            + chain.slice().reverse().map((mark) => `${mark}}`).join('') + suffix
          const tree = parse(source)
          const children = (tree.children[0] as { children: Inline[] }).children
          expect(markTree(toMarkdown(tree).output), source).toBe(sourceMarks(children))
          variants++
        }
      }
    }
    expect(variants).toBe(500)
  })
})
