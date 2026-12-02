// carve#7404: the Markdown and ANSI exports keep the task box of an ordered list item, as they do for a bullet item.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const md = (source: string): string => toMarkdown(parse(source)).output
const ansi = (source: string): string => toAnsi(parse(source), { useColors: false }).output

describe('an ordered task item keeps its box (carve#7404)', () => {
  it('writes the ticket input in Markdown', () => {
    expect(md('1. [x] a\n2. [ ] b\n\n- [x] c\n')).toBe('1. [x] a\n2. [ ] b\n\n- [x] c\n')
  })

  it.each([
    ['3) [X] a\n4) [ ] b\n', '3) [x] a\n4) [ ] b\n'],
    ['1. [x] a\n\n   more\n2. [ ] b\n', '1. [x] a\n\n   more\n2. [ ] b\n'],
    ['- [ ] a\n  1. [x] n\n', '- [ ] a\n  1. [x] n\n'],
    ['1. [x] a\n   - [ ] n\n', '1. [x] a\n   - [ ] n\n'],
    ['> 1. [x] a\n', '> 1. [x] a\n'],
    ['1. a\n2. b\n', '1. a\n2. b\n'],
  ])('writes %j in Markdown', (source, expected) => {
    expect(md(source)).toBe(expected)
  })

  it('reports no loss for the box', () => {
    expect(toMarkdown(parse('1. [x] a\n')).diagnostics).toEqual([])
  })

  it('draws the box after the number in ANSI', () => {
    expect(ansi('1. [x] a\n2. [ ] b\n')).toBe('1. ☑ a\n2. ☐ b\n')
    expect(ansi('1. a\n')).toBe('1. a\n')
  })

  it('leaves plain text as for a bullet task, which has no box there either', () => {
    expect(toPlainText(parse('1. [x] a\n\n- [x] c\n')).output).toBe('1. a\n\n- c\n')
  })
})
