import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('escaped raw HTML block separation (carve#7226)', () => {
  it('restores the 0.1 blank run after a raw block', () => {
    expect(markdown('```=html\nb\n\n```\n\nafter')).toBe('b\n\nafter\n')
  })

  it('keeps one blank line between visible blocks across 1000 raw payloads', () => {
    const first = ['a', 'b', 'word', '42', 'é', '&', '<b>', 'one two', 'x-y', 'end']
    const last = ['after', 'tail', 'word', '42', 'é', 'next', 'x-y', 'two words', 'end', 'z']
    let checked = 0
    for (const value of first) for (let blanks = 0; blanks < 10; blanks++) for (const next of last) {
      const source = `\`\`\`=html\n${value}\n${'\n'.repeat(blanks)}\`\`\`\n\n${next}`
      const escaped = value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
      expect(markdown(source), source).toBe(`${escaped}\n\n${next}\n`)
      checked++
    }
    expect(checked).toBe(1000)
  })

  it.each([
    ['> ```=html\n> b\n> \n> ```\n> \n> after', '> b\n>\n>\n> after\n'],
    ['before\n\n```=html\nb\n\n```\n\nafter', 'before\n\nb\n\nafter\n'],
  ])('keeps the separator in adjacent and nested blocks: %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })

  it('keeps the 0.1 quote blank count for zero to three authored empty lines', () => {
    for (let blanks = 0; blanks < 4; blanks++) {
      const source = `> \`\`\`=html\n> b\n${'>\n'.repeat(blanks)}> \`\`\`\n>\n> after`
      expect(markdown(source)).toBe(`> b\n${'>\n'.repeat(blanks + 1)}> after\n`)
    }
  })
})
