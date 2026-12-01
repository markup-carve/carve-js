import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('C2-M-046, C2-M-052, C2-M-082: reports each attribute a hard break cannot hold', () => {
  const result = importDocument('<p>a<br aria-label="KEPT" title="t" id="i" class="c" data-x="x">b</p>', { from: 'html' })
  expect(result.source).toBe('a\\\nb\n')
  expect(result.diagnostics).toHaveLength(5)
  for (const name of ['aria-label', 'title', 'id', 'class', 'data-x']) {
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'import-attribute-dropped', channel: 'render-loss', foreignType: 'br',
      message: `Attribute ${name} of br dropped`,
    }))
  }
})

it('C2-M-082: reports rejected and harmless attributes once per break', () => {
  const result = importDocument('<p>a<br title="one" onclick="x()">b<br title="two">c</p>', { from: 'html' })
  expect(result.source).toBe('a\\\nb\\\nc\n')
  expect(result.diagnostics.filter(entry => entry.code === 'import-attribute-dropped').map(entry => entry.message)).toEqual([
    'Attribute title of br dropped',
    'Attribute onclick dropped: an event handler',
    'Attribute title of br dropped',
  ])
})

it.each([
  '<h2>a<br title="x">b</h2>',
  '<blockquote><p>a<br title="x">b</p></blockquote>',
  '<ul><li>a<br title="x">b</li></ul>',
  '<table><tr><td>a<br title="x">b</td></tr></table>',
])('C2-M-082: reports the break attribute within %s', html => {
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.filter(entry => entry.code === 'import-attribute-dropped')).toEqual([
    expect.objectContaining({ foreignType: 'br', message: 'Attribute title of br dropped' }),
  ])
})
