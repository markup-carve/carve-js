// The 0.1.17 test test/djot-table-attribute-boundaries.test.ts kept a span before an attribute that a table cell cuts.
// That was djot.js 0.3.2; djot.js main 00eb258 (carve#6643) makes brackets a span only before a complete attribute,
// and the cell holds none, so the brackets stay text (ruling on carve-js#5835). The cell boundary itself is unchanged.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

it('keeps brackets as text before an attribute the cell boundary cuts (carve-js#5835)', () => {
  const result = importDocument('| [x]{title="a|b"} |\n', { from: 'djot' })
  expect(result.source).toBe('| [x]{title=“a | b” |\n')
  expect(render(result.source)).toContain('<tr><td>[x]{title=“a</td><td>b”</td></tr>')
})

it('keeps the span before an escaped pipe inside the cell', () => {
  expect(render(importDocument('| [x]{title="a\\|b"} |\n', { from: 'djot' }).source))
    .toContain('<tr><td><span title="a|b">x</span></td></tr>')
})
