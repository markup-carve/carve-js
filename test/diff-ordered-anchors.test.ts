import { expect, it } from 'vitest'
import { align, type Matcher } from '../src/diff-align.ts'

const ids: Matcher<number> = { same: (a, b) => a === b, key: String, canPair: () => false }

it('retains the earliest ordered anchors around repeated and unshared items', () => {
  const result = align([1, 2, 2, 3, 5, 6, 8], [0, 2, 2, 2, 4, 5, 7, 8], ids)
  expect(result.map(step => [step.kind, step.next ?? step.old])).toEqual([
    ['old', 1], ['new', 0], ['same', 2], ['same', 2], ['old', 3], ['new', 2], ['new', 4],
    ['same', 5], ['old', 6], ['new', 7], ['same', 8],
  ])
})

it('uses the exact LCS when taking the earliest equal item would lose later matches', () => {
  const result = align([4, 1, 2, 3, 5, 6], [1, 2, 3, 4, 6, 5], ids)
  expect(result.filter(step => step.kind === 'same').map(step => step.next)).toEqual([1, 2, 3, 5])
})
