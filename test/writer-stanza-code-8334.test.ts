import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

it.each(['a\n%% c\nb', 'a\nb', 'a\n\nb'])('reports only the missing stanza code for %j', value => {
  const html = `<div class="line-block" data-carve-line-block=""><p><code>${value}</code></p></div>`
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe(`::: |\n\`${value}\`\n:::\n`)
  expect(result.diagnostics).toEqual([expect.objectContaining({
    code: 'structure-unspellable', path: '/children/0/children/0/children/0',
  })])
})
