// Port of carve-php 0.1.18 tests/DeepCheckInlineRulingsTest.php::testTheFormatterKeepsACellDestination.
import { describe, expect, it } from 'vitest'
import { format, render } from '../src/index.ts'

describe('carve#7061: backslashes before a table cell destination pipe', () => {
  it('keeps the one-cell link and image spelling for odd backslash runs', () => {
    for (const count of [1, 3, 5]) {
      for (const marker of ['', '!']) {
        const input = `| ${marker}[x](/a${'\\'.repeat(count)}|b) |\n`
        expect(format(input), `${marker} with ${count} backslashes`).toBe(input)
        expect(render(format(input))).toBe(render(input))
      }
    }
  })
})
