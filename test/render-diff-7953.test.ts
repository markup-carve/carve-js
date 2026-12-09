import { describe, expect, it } from 'vitest'
import { treeKey, treesEqual } from '../src/ast-json.ts'
import { align, PAIR_BUDGET, type Matcher } from '../src/diff-align.ts'
import { parse, renderDiff } from '../src/index.ts'

const tree = (source: string) => parse(source, { positions: false })
const count = (html: string, marker: string): number => html.split(marker).length - 1
const ids: Matcher<number> = { same: (a, b) => a === b, key: String, canPair: () => false }

describe('renderDiff pair budget (C2-H-220, carve#7953)', () => {
  it('is 4,000,000 pairs', () => {
    expect(PAIR_BUDGET).toBe(4_000_000)
  })

  it('aligns block lists at the budget and deletes then inserts past it', () => {
    const paragraphs = (first: string, n: number): string => [first, ...Array.from({ length: n - 1 }, () => 'b')].join('\n\n') + '\n'
    const atBudget = renderDiff(tree(paragraphs('x', 2000)), tree(paragraphs('y', 1999) + '\nz\n'))
    expect(count(atBudget, '<del class="carve-diff">')).toBe(2)
    const past = renderDiff(tree(paragraphs('x', 2000)), tree(paragraphs('y', 2000) + '\nz\n'))
    expect(count(past, '<del class="carve-diff">')).toBe(2000)
    expect(count(past, '<ins class="carve-diff">')).toBe(2001)
    expect(past.lastIndexOf('<del')).toBeLessThan(past.indexOf('<ins'))
  })

  it('keeps the common leading and trailing runs past the budget', () => {
    const old = [7, ...Array.from({ length: 2000 }, () => 1), 8]
    const next = [7, ...Array.from({ length: 2001 }, () => 2), 8]
    const steps = align(old, next, ids)
    expect(steps[0]).toEqual({ kind: 'same', old: 7, next: 7 })
    expect(steps.at(-1)).toEqual({ kind: 'same', old: 8, next: 8 })
    expect(steps.slice(1, 2001).every((step) => step.kind === 'old')).toBe(true)
    expect(steps.slice(2001, -1).every((step) => step.kind === 'new')).toBe(true)
  })

  it('anchors the earliest equal new item where both lists end alike', () => {
    expect(align([1], [3, 1, 1], ids).map((step) => step.kind)).toEqual(['new', 'same', 'new'])
    expect(align([2, 1], [1, 2, 1], ids).map((step) => step.kind)).toEqual(['new', 'same', 'same'])
  })
})

describe('treeKey', () => {
  it('is shared by trees that compare equal', () => {
    const pairs: [string, string][] = [['*a* b\n', '*a* b\n'], ['- a\n- b\n', '- a\n- b\n'], ['|= H |\n| c |\n', '|= H |\n| c |\n']]
    for (const [a, b] of pairs) {
      const left = parse(a)
      const right = tree(b)
      expect(treesEqual(left, right)).toBe(true)
      expect(treeKey(left)).toBe(treeKey(right))
    }
  })

  it('joins adjacent texts as the comparison does', () => {
    const split = { type: 'paragraph', children: [{ type: 'text', value: 'a' }, { type: 'text', value: 'b' }] }
    const whole = { type: 'paragraph', children: [{ type: 'text', value: 'ab' }] }
    expect(treesEqual(split as never, whole as never)).toBe(true)
    expect(treeKey(split as never)).toBe(treeKey(whole as never))
  })
})
