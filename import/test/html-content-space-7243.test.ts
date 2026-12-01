import { describe, expect, it } from 'vitest'
import { encodeTree, parse } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

type Node = { type: string, value?: string, children?: Node[] }

function hasSoleTextParagraph(nodes: Node[], value: string): boolean {
  return nodes.some(node => (node.type === 'paragraph' && node.children?.length === 1
    && node.children[0]?.type === 'text' && node.children[0].value === value)
    || (node.children !== undefined && hasSoleTextParagraph(node.children, value)))
}

describe('carve#7243: C2-M-012 and C2-M-016 classify only ASCII whitespace as a blank run', () => {
  it('keeps a bare no-break space as a paragraph in a div, without an import-loss diagnostic', () => {
    const result = importDocument('<div>&nbsp;</div>', { from: 'html' })
    expect(result.source).toBe(':::\n\u00a0\n:::\n')
    expect(result.document.children).toEqual([{ type: 'div', children: [
      { type: 'paragraph', children: [{ type: 'text', value: '\u00a0' }] },
    ] }])
    expect(result.diagnostics).toEqual([])
  })

  it('keeps content in 1000 variants of spelling, container, nesting, position and adjacent ASCII space', () => {
    const hosts = ['div', 'blockquote', 'section', 'article']
    const values = ['\u00a0', '\u202f', '\u3000']
    const entities = ['&nbsp;', '&#x202f;', '&#x3000;']
    for (let index = 0; index < 1000; index++) {
      const host = hosts[index % hosts.length]!
      const valueIndex = Math.floor(index / 4) % values.length
      const value = values[valueIndex]!
      const spelling = Math.floor(index / 12) % 2 === 0 ? value : entities[valueIndex]!
      const position = Math.floor(index / 24) % 3
      const nested = Math.floor(index / 72) % 2 === 1
      const padding = Math.floor(index / 144) % 3
      const run = `${padding === 1 ? ' ' : ''}${spelling}${padding === 2 ? '\t' : ''}`
      const before = position === 0 ? '' : `<p>before ${index}</p>`
      const after = position === 2 ? '' : `<p>after ${index}</p>`
      const body = nested ? `<div>${before}${run}${after}</div>` : `${before}${run}${after}`
      const result = importDocument(`<${host}>${body}</${host}>`, { from: 'html' })
      expect(hasSoleTextParagraph(result.document.children as Node[], value)).toBe(true)
      expect(result.diagnostics.map(entry => entry.code).includes('import-whitespace-normalized')).toBe(padding !== 0)
      const clean = (tree: typeof result.document): unknown => (JSON.parse(encodeTree(tree),
        (key, entry: unknown) => key === 'pos' ? undefined : entry) as { children: unknown }).children
      expect(clean(parse(result.source))).toEqual(clean(result.document))
    }
  })

  it('still drops ASCII-space-only runs', () => {
    for (const whitespace of [' ', '\t', '\n', '\f', '\r', ' \t\n\f\r']) {
      const result = importDocument(`<div>${whitespace}</div>`, { from: 'html' })
      expect(result.document.children).toEqual([{ type: 'div', children: [] }])
    }
  })
})
