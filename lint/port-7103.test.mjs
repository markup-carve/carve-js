import { expect, it } from 'vitest'
import { lint } from './lint.ts'

// Port of carve-rs 0.1.14 tests/a_quote_fence_below_a_quote_lints.rs.
it('reports a sibling quote fence after a marked quote in a list item (carve#7103)', () => {
  const source = '- > a\n  ::: >\n  b\n  :::\n'
  const found = lint(source).filter((entry) => entry.code === 'quote-fence-ends-the-quote-above')
  expect(found).toHaveLength(1)
  expect(found[0].range.startOffset).toBe(8)
  expect(lint('- > a\n  > ::: >\n  > b\n  > :::\n').map((entry) => entry.code))
    .not.toContain('quote-fence-ends-the-quote-above')
  expect(lint('> a\n> \n::: >\nb\n:::\n').filter((entry) =>
    entry.code === 'quote-fence-ends-the-quote-above')).toHaveLength(1)
  expect(lint('- > a\n  > \n  ::: >\n  b\n  :::\n').filter((entry) =>
    entry.code === 'quote-fence-ends-the-quote-above')).toHaveLength(1)
  expect(lint('- > a\n::: >\nb\n:::\n').filter((entry) =>
    entry.code === 'quote-fence-ends-the-quote-above')).toHaveLength(0)
})
