import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

it.each([
  ['<p>x <a href="#k" data-carve-autolink>#k</a></p>', '/children/0/children/1'],
  ['<blockquote><p>x <a href="#1" data-carve-autolink>#1</a></p></blockquote>', '/children/0/children/0/children/1'],
] as const)('reports an unspellable atom after surviving text at its own path', (html, path) => {
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path)).toEqual([path])
})
