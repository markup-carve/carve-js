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
  term.children.push({ type: 'text', value: ' b' }, { ...link, children: [{ type: 'text', value: 'r' }] })
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/1'])
  term.children.splice(2)
  term.children[0] = { type: 'text', value: 'a ', attrs: { classes: ['x'] } }
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toContain('/children/0/children/0/children/0/attrs')
  term.children.splice(0, 1, { type: 'text', value: 'a' }, { type: 'text', value: ' ' })
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/2'])
  term.children.splice(0, 2, { type: 'text', value: 'a ' })
  link.children.push({ type: 'emphasis', children: [{ type: 'text', value: 'e' }] })
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/1'])
  link.children.pop()
  term.children.shift()
  link.children = [{ type: 'text', value: 'r' }]
  expect(writeWithDiagnostics(tree).diagnostics).toEqual([])
})

it.each([false, true])('keeps the shifted math loss with equal sibling counts %s', equal => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'block_quote', children: [
      { type: 'paragraph', children: [
        { type: 'image', src: 'u', alt: 'a\n\nb' }, { type: 'math', display: false, value: 'c\n| d' },
      ] },
      { type: 'paragraph', children: [
        { type: 'text', value: 'a ' }, { type: 'math', display: false, value: 'c\n| d' },
        { type: 'code', value: 'z' },
      ] },
    ] },
  ] }
  const quote = tree.children[0]
  if (equal && quote?.type === 'block_quote' && quote.children[0]?.type === 'paragraph') {
    quote.children[0].children.push({ type: 'text', value: '!' })
    quote.children.push({ type: 'paragraph', children: [] })
  }
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toContain('/children/0/children/1/children/1/value')
})

it('keeps an intact leaf before a collapsed sibling when another leaf also survives', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'definition_list', children: [
      { type: 'definition_term', children: [
        { type: 'code', value: 'c\n| d' }, { type: 'text', value: 'a ' },
        { type: 'link', key: 'r', namespace: 'link', refForm: 'shortcut', href: 'https://r',
          children: [{ type: 'text', value: '[r]' }] },
      ] },
      { type: 'definition_description', children: [
        { type: 'paragraph', children: [{ type: 'math', display: false, value: 'c\n| d' }] },
      ] },
    ] },
    { type: 'link_reference_definition', key: 'r', namespace: 'link', href: 'https://r' },
  ] }
  expect(writeWithDiagnostics(tree).diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/2'])
  expect(() => write(tree)).toThrow()
})
