import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

it('C2-M-043: reports each figure attribute replaced by its captioned block', () => {
  const html = '<figure lang="fr" title="a"><blockquote lang="de" title="b"><p>x</p></blockquote><figcaption>c</figcaption></figure>'
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.map(({ code, range }) => ({ code, range }))).toEqual([
    { code: 'import-attribute-dropped', range: { startOffset: 0, endOffset: html.length } },
    { code: 'import-attribute-dropped', range: { startOffset: 0, endOffset: html.length } },
  ])
})
