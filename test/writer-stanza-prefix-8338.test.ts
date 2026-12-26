import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

it.each([
  [
    '<blockquote><div class="line-block" data-carve-line-block=""><p><code>a\n%% c\nb</code></p></div></blockquote>',
    '> ::: |\n> `a\n> %% c\n> b`\n> :::\n',
    '/children/0/children/0/children/0/children/0',
  ],
  [
    '<ul><li><div class="line-block" data-carve-line-block=""><p><code>a\n%% c\nb</code></p></div></li></ul>',
    '- ::: |\n  `a\n  %% c\n  b`\n  :::\n',
    '/children/0/children/0/children/0/children/0/children/0',
  ],
])('keeps stanza continuations inside their container in %s', (html, source, path) => {
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toEqual([expect.objectContaining({ code: 'structure-unspellable', path })])
})

// C2-W-016: a blank line in a code span is written as spaces, so the span stays on one line.
it('writes a blank line in a stanza inside a quote and a list as spaces', () => {
  const html = '<blockquote><ul><li><div class="line-block" data-carve-line-block=""><p><code>a\n\nb</code></p></div></li></ul></blockquote>'
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe('> - ::: |\n>   `a  b`\n>   :::\n')
  expect(result.diagnostics).toEqual([
    expect.objectContaining({ code: 'field-unspellable', path: '/children/0/children/0/children/0/children/0/children/0/children/0/value' }),
  ])
})
