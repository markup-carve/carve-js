import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('does not report empty Djot class groups as lost footnote attributes (carve#7473)', () => {
  const input = '{.a}\n[^a]: alpha\n\n{.}\n[^b]: beta\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe('[^a]: alpha\n\n[^b]: beta\n')
  expect(result.diagnostics.filter(entry => entry.code === 'import-attribute-dropped').map(entry => entry.range))
    .toEqual([{ startOffset: 0, endOffset: 4 }])
})

it('keeps 1,000 empty-group sibling variants free of false note losses', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
  const groups = ['{.}', '{ . }', '{. %x%}', '{%x% .}', '{.  }']
  const prefixes = ['', 'p\n\n', '# h\n\n', '> q\n\n']
  let count = 0
  for (const name of names) for (const group of groups) for (const prefix of prefixes) {
    for (const suffix of ['', `\n\nx[^${name}]`, '\n\np', '\n\n> q', '\n\n- item']) {
      const input = `${prefix}{.real}\n[^r]: real\n\n${group}\n[^${name}]: note${suffix}\n`
      const losses = importDocument(input, { from: 'djot' }).diagnostics
        .filter(entry => entry.code === 'import-attribute-dropped' && entry.foreignType === 'footnote')
      expect(losses.map(entry => entry.range), input).toEqual([{ startOffset: prefix.length, endOffset: prefix.length + 7 }])
      count++
    }
  }
  expect(count).toBe(1_000)
})
