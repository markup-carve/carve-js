import { expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'

const code = { type: 'code' as const, value: 'c\n| d' }
const quote = (beside: object): DocumentNode => ({ type: 'document', astVersion: '3.0', children: [
  { type: 'block_quote', children: [{ type: 'paragraph', children: [code, beside] }] },
] }) as DocumentNode

it.each(['a\n| q |\nb', 'a\n\nb'])('reports an image beside multiline code that is lost in a block quote (%j)', (alt) => {
  const { diagnostics } = writeWithDiagnostics(quote({ type: 'image', src: 'u', alt }))
  expect(diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
    ['structure-unspellable', '/children/0/children/0/children/1'],
  ])
})

it('reports no loss where the image beside the code reads back', () => {
  const tree = quote({ type: 'image', src: 'u', alt: 'a\nb' })
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(parse(source, { positions: false }).children).toEqual(tree.children)
})
