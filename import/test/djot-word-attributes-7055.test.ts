import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('attaches an attribute to the entire escaped Djot word (carve#7055, 0.1 ADjotAttributeWordKeepsEveryEscapedCharacterTest.php)', () => {
  const result = importDocument('\\{a\\_b}{.c}', { from: 'djot' })
  expect(result.source).toBe('[{a_b}]{.c}\n')
  expect(render(result.source)).toBe('<p><span class="c">{a_b}</span></p>')
  expect(importDocument('x\\{a\\_b}{.c}', { from: 'djot' }).source).toBe('[x{a_b}]{.c}\n')
  expect(importDocument('x \\{a\\_b}{.c} y', { from: 'djot' }).source).toBe('x [{a_b}]{.c} y\n')
  expect(importDocument('> \\{a\\_b}{.c}', { from: 'djot' }).source).toBe('> [{a_b}]{.c}\n')
  expect(importDocument('a\\*\u2003b{.x}', { from: 'djot' }).source).toBe('a*\u2003[b]{.x}\n')
  const withRanges = importDocument('\\{a\\_b}{.c}', { from: 'djot', constructs: true })
  expect(withRanges.constructs).toContainEqual({ construct: 'span', node: 'span', status: 'preserved',
    range: { startOffset: 0, endOffset: 7 } })
})

it('keeps a large escaped Djot paragraph importable', () => {
  const input = '\\*'.repeat(130_000) + '\\{a\\_b}{.c}'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toContain('{a_b}]{.c}')
  expect(result.diagnostics).toEqual([])
})
