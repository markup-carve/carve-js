import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps the closing-parenthesis delimiter of Djot ordered lists (carve#7214)', () => {
  const cases: [string, string][] = [
    ['1) a\n2) b', '1)'],
    ['a) a\nb) b', 'a)'],
    ['I) a\nII) b', 'I)'],
    ['> 1) a\n> 2) b', '1)'],
    ['- parent\n\n  1) a\n  2) b', '1)'],
  ]
  for (const [input, marker] of cases) {
    const source = importDocument(input, { from: 'djot' }).source
    expect(source, input).toContain(`${marker} a`)
    expect(render(source), input).toContain('data-delim=")"')
  }
  expect(importDocument('1. a\n2. b', { from: 'djot' }).source).not.toContain('1) a')
  expect(importDocument('(1) a\n(2) b', { from: 'djot' }).source).not.toContain('1) a')
})
