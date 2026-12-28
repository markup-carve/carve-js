import { expect, it } from 'vitest'
import { parse, render, renderDiff, type RenderOptions } from '../public/index.ts'

const diff = (before: string, after: string, options?: RenderOptions): string =>
  renderDiff(parse(before), parse(after), options)
const block = (inner: string, indent = ''): string =>
  `${indent}<del class="carve-diff">\n${indent}  <p>${inner}</p>\n${indent}</del>`

it('marks the old paragraph as a deleted block when the new one writes nothing (C2-H-019)', () => {
  expect(diff('one\n', '{% c %}\n')).toBe(block('one'))
  expect(diff('*one* two\n', '{% c %}\n')).toBe(block('<strong>one</strong> two'))
  expect(diff('x\n\none\n', 'x\n\n{% c %}\n')).toBe(`<p>x</p>\n${block('one')}`)
  expect(diff('[one]{.x}\n', '[]{.x}\n', { profile: 'comment' })).toBe(block('one'))
})

it('marks it inside a quote, a list item and a section', () => {
  expect(diff('> one\n', '> {% c %}\n')).toBe(`<blockquote>\n${block('one', '  ')}\n</blockquote>`)
  expect(diff('- x\n\n  one\n', '- x\n\n  {% c %}\n'))
    .toBe(`<ul>\n  <li>x\n${block('one', '    ')}\n  </li>\n</ul>`)
  expect(diff('- one\n\n  x\n', '- {% c %}\n\n  x\n')).toContain(block('one', '    '))
  expect(diff('# h\n\none\n', '# h\n\n{% c %}\n'))
    .toBe(`<section id="h">\n  <h1>h</h1>\n${block('one', '  ')}\n</section>`)
})

it('keeps the other direction and a change between two empty paragraphs', () => {
  expect(diff('{% c %}\n', 'one\n')).toBe('<p><ins class="carve-diff">one</ins></p>')
  expect(diff('{% c %}\n', '{% d %}\n')).toBe('')
  expect(diff('{% c %}\n\nx\n', '{% d %}\n\nx\n')).toBe(render(parse('x\n')))
})
