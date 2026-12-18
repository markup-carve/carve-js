import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

it.each([
  [
    '<blockquote><div class="line-block" data-carve-line-block=""><p><em><span class="math inline">\\(c\nd\\)</span></em></p></div></blockquote>',
    '> ::: |\n> /$`c\n> d`/\n> :::\n',
    '/children/0/children/0/children/0/children/0/children/0',
  ],
  [
    '<blockquote><ul><li><div class="line-block" data-carve-line-block=""><p><em><span class="math inline">\\(a\n\nb\\)</span></em></p></div></li></ul></blockquote>',
    '> - ::: |\n>   /$`a\n>\n>   b`/\n>   :::\n',
    '/children/0/children/0/children/0/children/0/children/0/children/0/children/0',
  ],
])('keeps stanza continuations inside their container in %s', (html, source, path) => {
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toEqual([expect.objectContaining({ code: 'structure-unspellable', path })])
})
