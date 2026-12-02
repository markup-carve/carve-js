import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

it('C2-W-011, C2-W-117, C2-W-158: reports each unspellable sibling in one block', () => {
  const html = '<p><a href="x y"> </a><a href="x y"> </a></p>'
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toEqual([
    'structure-unspellable /children/0/children/0',
    'structure-unspellable /children/0/children/1',
  ])
})

it.each([
  ['<p>a<a href="x y"> </a><a href="x y"> </a></p>', ['/children/0/children/1', '/children/0/children/2']],
  ['<p><a href="x y"> </a>v<a href="x y"> </a></p>', ['/children/0/children/0', '/children/0/children/2']],
  ['<blockquote><p><a href="x y"> </a><a href="x y"> </a></p></blockquote>',
    ['/children/0/children/0/children/0', '/children/0/children/0/children/1']],
])('keeps the sibling paths with text and container context: %s', (html, paths) => {
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.filter(({ code }) => code === 'structure-unspellable').map(({ path }) => path)).toEqual(paths)
})
