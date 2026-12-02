import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps an unresolved formatted collapsed reference literal when its written key names a heading (carve#7298)', () => {
  const result = importDocument('# a\0\n\n[_a_�][]', { from: 'djot' })
  expect(result.source).toBe('= a�\n\n\\[/a/�]\\[]\n')
  expect(result.diagnostics).toMatchObject([{ code: 'structure-unspellable', severity: 'warning',
    channel: 'render-loss', message: 'An unresolved Djot reference loses its link element.' }])
  expect(render(result.source)).toBe('<section id="a�">\n  <h1>a�</h1>\n  <p>[<em>a</em>�][]</p>\n</section>')
})

it.each([
  ['*a*�', '*a*�', '<strong>a</strong>�'],
  ['`a`�', '`a`�', '<code>a</code>�'],
  ['~a~�', '{,a,}�', '<sub>a</sub>�'],
  ['{=a=}�', '{=a=}�', '<mark>a</mark>�'],
])('keeps the collapsed reference shadowed after writing %s (carve#7298)', (label, written, html) => {
  const result = importDocument(`# a\0\n\n[${label}][]`, { from: 'djot' })
  expect(result.source).toBe(`= a�\n\n\\[${written}]\\[]\n`)
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['structure-unspellable'])
  expect(render(result.source)).toContain(`<p>[${html}][]</p>`)
})
