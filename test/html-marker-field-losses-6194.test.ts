import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { writeWithDiagnostics, type DocumentNode } from '../src/index.ts'

it('C2-W-011: reports every unspellable field of marker-owned HTML nodes', () => {
  const cases: [string, string][] = [
    ['<dl><dt lang="de" title="t">a</dt><dd>b</dd></dl>', '/children/0/children/0'],
    ['<dl><dt>a</dt><dd lang="de" title="t">b</dd></dl>', '/children/0/children/1'],
    ['<figure><img src="i" alt="x"><figcaption lang="de" title="t">c</figcaption></figure>', '/children/0/caption'],
  ]
  for (const [html, path] of cases) {
    const result = importDocument(html, { from: 'html' })
    const losses = result.diagnostics.filter(entry => entry.code === 'field-unspellable').map(entry => entry.path)
    expect(losses.sort()).toEqual([`${path}/attrs`, `${path}/lang`].sort())
  }
})

it('C2-W-011: marker fields remain attributed with a line-feed value elsewhere', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: 'x' }], attrs: { keyValues: [['title', 'a\nb']] } },
    { type: 'definition_list', children: [
      { type: 'definition_term', children: [{ type: 'text', value: 'a' }], lang: 'de',
        attrs: { keyValues: [['title', 't']] } },
      { type: 'definition_description', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'b' }] }] },
    ] },
  ] }
  const paths = writeWithDiagnostics(tree).diagnostics.filter(entry => entry.code === 'field-unspellable')
    .map(entry => entry.path)
  expect(paths).toContain('/children/1/children/0/attrs')
  expect(paths).toContain('/children/1/children/0/lang')
  expect(paths).not.toContain('/children/1')
})


it('C2-W-011: marker fields in expanded include children are not writer losses', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'include', path: 'x.crv', file: 'x.crv', children: [
      { type: 'definition_list', children: [
        { type: 'definition_term', lang: 'de', children: [{ type: 'text', value: 'a' }] },
        { type: 'definition_description', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'b' }] }] },
      ] },
    ] },
  ] }
  const result = writeWithDiagnostics(tree)
  expect(result.source).toBe('{{ x.crv }}\n')
  expect(result.diagnostics.filter(entry => entry.code === 'field-unspellable')).toEqual([])
})
