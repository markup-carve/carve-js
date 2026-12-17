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
