import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

// Port of 0.1 test/a-container-label-keeps-tabs-on-html-import.test.ts.
it('keeps a representable div label after HTML whitespace folding', () => {
  const input = '<div><p class="div-label">a  b\nc</p><p>body</p></div>'
  const imported = importDocument(input, { from: 'html' })
  expect(imported.source).toBe('::: [a b c]\nbody\n:::\n')
  expect(imported.diagnostics).toEqual([])
  expect(render(imported.source)).toContain('<p class="div-label">a b c</p>')
})

it('retains authored tabs in a single-line HTML label', () => {
  const imported = importDocument('<div><p class="div-label">a\t\tb</p><p>body</p></div>', { from: 'html' })
  expect(imported.source).toBe('::: [a\t\tb]\nbody\n:::\n')
  expect(imported.diagnostics).toEqual([])
})
