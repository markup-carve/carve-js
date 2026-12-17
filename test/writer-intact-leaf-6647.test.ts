import { expect, it } from 'vitest'
import type { DocumentNode, LinkNode } from '../src/ast.ts'
import { write, writeWithDiagnostics } from '../src/index.ts'

it.each(['| d', '= d', 'd'])('reports the unread term beside intact code ending in %s', line => {
  const link: LinkNode = { type: 'link', key: 'r', namespace: 'link', refForm: 'shortcut',
    children: [{ type: 'text', value: '[r]' }], href: 'https://r' }
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'definition_list', children: [
      { type: 'definition_term', children: [link] },
      { type: 'definition_description', children: [
        { type: 'paragraph', children: [{ type: 'code', value: 'c\n' + line }] },
      ] },
    ] },
    { type: 'link_reference_definition', key: 'r', namespace: 'link', href: 'https://r' },
  ] }
  const result = writeWithDiagnostics(tree)
  expect(result.source).toBe(':: [[r\\]]\n: `c\n  ' + line + '`\n\n[r]: https://r\n')
  expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['structure-unspellable', '/children/0/children/0/children/0'],
  ])
  expect(() => write(tree)).toThrow()
  const list = tree.children[0]
  const term = list?.type === 'definition_list' ? list.children[0] : undefined
  if (term?.type !== 'definition_term') throw new Error('expected term')
  term.children.unshift({ type: 'text', value: 'a ' })
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/1'])
  link.children = [{ type: 'text', value: 'r' }]
  expect(writeWithDiagnostics(tree).diagnostics).toEqual([])
})
