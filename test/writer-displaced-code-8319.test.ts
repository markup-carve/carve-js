import { expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { write, writeWithDiagnostics } from '../src/index.ts'

function supplied(alt: string, link: boolean): DocumentNode {
  const children: Inline[] = [{ type: 'code', value: 'c\n| d' }, { type: 'image', src: 'u', alt }]
  const wrapper: Inline = link ? { type: 'link', href: 'v', children } : { type: 'strong', children }
  return { type: 'document', astVersion: '3.0', children: [
    { type: 'block_quote', children: [{ type: 'paragraph', children: [wrapper] }] },
  ] }
}

it.each([false, true])('keeps code displaced by an interrupted wrapper (link %s)', link => {
  const tree = supplied('a\n\nb', link)
  const result = writeWithDiagnostics(tree)
  expect(result.source).toBe('> ' + (link ? '[' : '*') + '`c\n> | d`![a\n>\n> b](u)' + (link ? '](v)' : '*') + '\n')
  expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['structure-unspellable', '/children/0/children/0/children/0'],
  ])
  expect(() => write(tree)).toThrow()
  expect(writeWithDiagnostics(supplied('a\nb', link)).diagnostics).toEqual([])
})

it('matches both paragraphs when the first split shifts the next one', () => {
  const tree = supplied('a\n\nb', false)
  const quote = tree.children[0]!
  if (quote.type !== 'block_quote') throw new Error('expected quote')
  quote.children.push(structuredClone(quote.children[0]!))
  const result = writeWithDiagnostics(tree)
  expect(result.source.match(/c\n> \| d/gu)).toHaveLength(2)
  expect(result.diagnostics.map(entry => entry.path)).toEqual([
    '/children/0/children/0/children/0', '/children/0/children/1/children/0',
  ])
})

it('tracks a surviving strong across coalesced text', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'block_quote', children: [{ type: 'paragraph', children: [
      { type: 'text', value: 'a' }, { type: 'text', value: 'b' },
      { type: 'strong', children: [{ type: 'code', value: 'c\n| d' }] },
      { type: 'image', src: 'u', alt: 'a\n\nb' },
    ] }] },
  ] }
  expect(writeWithDiagnostics(tree).diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/0/children/3'])
})

it('keeps independent losses and places the wrapper at its own byte range', () => {
  const tree = supplied('a\n\nb', false)
  const quote = tree.children[0]!
  if (quote.type !== 'block_quote' || quote.children[0]?.type !== 'paragraph') throw new Error('expected paragraph')
  quote.children[0].children[0]!.pos = {
    startOffset: 2, endOffset: 23, startLine: 1, startColumn: 3, endLine: 4, endColumn: 9,
  }
  tree.children.push({ type: 'paragraph', children: [{ type: 'image', src: 'u', alt: 'a\n\nb' }] })
  const { diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics.map(entry => entry.path)).toContain('/children/1/children/0')
  expect(diagnostics.find(entry => entry.path === '/children/0/children/0/children/0')?.range)
    .toEqual({ startOffset: 2, endOffset: 23 })
})
