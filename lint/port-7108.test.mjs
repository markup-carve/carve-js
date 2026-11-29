import { expect, it } from 'vitest'
import { lint } from './lint.ts'

// Port of carve-js 0.1.17 test/nested-footnote-lint-sites.test.ts.
it('reports an unused footnote key once and later definitions as duplicates (carve#7108)', () => {
  const source = '- a\n\n[^f]: t\n[^f]: a\n[^f]: b\n'
  const found = lint(source).filter((entry) =>
    entry.code === 'unused-footnote-definition' || entry.code === 'duplicate-footnote-definition')
  expect(found.map((entry) => [entry.code, entry.range.startOffset])).toEqual([
    ['unused-footnote-definition', 5],
    ['duplicate-footnote-definition', 13],
    ['duplicate-footnote-definition', 21],
  ])
  expect(lint('see [^f]\n\n[^f]: t\n[^f]: a\n').map((entry) => entry.code))
    .not.toContain('unused-footnote-definition')
})
