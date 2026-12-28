import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { decodeTree, writeWithDiagnostics } from '../src/index.ts'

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
  const paths = [path.slice(0, -'/children/0'.length), path]
  expect(result.diagnostics.map(({ code, path }) => `${code} ${path}`)).toEqual(paths.map((at) => `structure-unspellable ${at}`))
})

it('ignores math in an unused extension fallback when a sibling has a warning', () => {
  const extension = { name: 'demo.widget', version: '1' }
  const widget = {
    type: 'inline_extension', ...extension, children: [],
    fallback: [{ type: 'math', display: false, value: 'a\nb' }],
    source: { form: 'inline', name: 'kbd', body: 'x' },
  }
  const doc = decodeTree(JSON.stringify({
    type: 'document', astVersion: '3.0', extensions: [{ ...extension, required: false, slots: [] }],
    children: [{ type: 'line_block', children: [{ type: 'line', children: [widget, { type: 'image', src: 'u' }] }] }],
  }))
  const result = writeWithDiagnostics(doc)
  expect(result.source).toBe('::: |\n:kbd[x]![](u)\n:::\n')
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['image-alt-unknown'])
})
