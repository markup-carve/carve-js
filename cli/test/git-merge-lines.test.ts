import { expect, it } from 'vitest'
import { parse, write } from '../../src/index.ts'
import { mergeGitDocuments } from '../../src/tree-merge.ts'

function check(base: string, ours: string, theirs: string, expected: string | null): void {
  const result = mergeGitDocuments(parse(base), parse(ours), parse(theirs))
  if (expected === null) {
    expect(result.conflicts[0]?.reason).toBe('delete-edit')
  } else {
    expect(result.tree && write(result.tree)).toBe(expected + '\n')
  }
}

it('keeps deletions and shared replacements in either order', () => {
  for (const [base, left, right, expected] of [
    ['one\ntwo', 'one', 'one\nred *bold*', null],
    ['a\nb', 'A\\\nb', 'a\\\nB', 'A\\\nB'],
    ['a\nb *x\ny* c d', 'A\nb *x\ny* c\nd', 'a\nB *x Y* c d', 'A\nB *x Y* c d'],
    ['a\nb *x* c\nd', '[a](u)\nb *x* c d', 'a\nB *x* c', '[a](u)\nB *x* c'],
    ['see one\ntwo', 'see [one](a)\ntwo', 'see [one](a)', 'see [one](a)'],
    ['= Title\n\nbody', '= Title', '= Updated', '= Updated'],
    ['one\ntwo', 'one [two](a)', 'one [two](a) and more', 'one [two](a) and more'],
    ['one two', 'one [two](a)', 'one [two](a) and more', 'one [two](a) and more'],
  ] as const) {
    check(base, left, right, expected)
    check(base, right, left, expected)
  }
})

it('preserves both edits or reports delete-edit in 1,000 seeded triples', () => {
  let seed = 8327
  for (let i = 0; i < 1000; i++) {
    seed = seed * 48271 % 2147483647
    const a = 'word' + seed
    const mark = seed & 2 ? '*bold*' : '/italic/'
    const link = '[' + a + '](url)'
    const shared = a + ' ' + link
    const extra = shared + (seed & 4 ? ' and more' : ' ' + mark)
    const cases = [
      [a + '\ntwo', a, a + '\nred ' + mark, null],
      [a + '\nb ' + mark + ' c\nd', link + '\nb ' + mark + ' c d', a + '\nB ' + mark + ' c', link + '\nB ' + mark + ' c'],
      [a + ' two', shared, extra, extra],
      [a + '\nb\nc', 'A\nb\nc', a + '\nb', 'A\nb'],
    ] as const
    const [base, left, right, expected] = cases[(seed >> 3) % 4]!
    if (seed & 1) check(base, left, right, expected)
    else check(base, right, left, expected)
  }
})

it('does not absorb a deleted line or block into a shared replacement', () => {
  for (const [base, left, right] of [
    ['one\ntwo', 'one *new*', 'one *new*\nTWO'],
    ['one\ntwo', 'one *new*', 'one *new* TWO'],
    ['one\ntwo', 'one', 'one red *bold*'],
    ['one\ntwo', 'one', 'one red'],
    ['one two three', '[one](a) [three](b)', '[one](a) *two* [three](b)'],
    ['one two three', 'one [two](a)', 'one [two](a) three and more'],
    ['one two *x* hello', 'one [two](a) *x* hi[more](url)', 'one [two](a) *x* hello[more](url)'],
    ['= Title\n\nBody', '= New title', '= New title\n\nBody edited\n\nMore'],
  ] as const) {
    for (const [ours, theirs] of [[left, right], [right, left]] as const) {
      expect(mergeGitDocuments(parse(base), parse(ours), parse(theirs)).status).toBe('conflicted')
    }
  }
})
