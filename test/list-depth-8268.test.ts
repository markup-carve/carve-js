import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it('counts only matching list markers as siblings before closing quotes', () => {
  for (const [first, next, matches] of [
    ['-', '*', false], ['-', '-', true], ['1.', '2)', false], ['1.', '2.', true],
    ['a.', 'i.', true], ['i.', 'v.', true], ['i.', 'a.', false],
  ] as const) {
    for (let quotes = 194; quotes <= 199; quotes++) {
      const html = render(`${first} ${'> '.repeat(quotes)}x\n${next} y`)
      expect(html.includes(`x\n${next} y</p>`)).toBe(quotes >= (matches ? 198 : 197))
    }
  }
})
