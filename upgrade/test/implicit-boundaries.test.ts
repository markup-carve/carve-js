import { describe, expect, it } from 'vitest'
import { compareHtmlExact } from '../src/compare.ts'
import { html01, html02 } from '../src/engines.ts'
import { canWriteUpgrade, upgrade } from '../src/index.ts'

describe('0.1 corpus boundaries at the end of code and the start of a quote', () => {
  it.each([
    ['1026', '|`\\|\n', '|`\\|` |\n', 'U-057'],
    ['1026-2', '| a | ``b\\|\n', '| a | ``b\\|`` |\n', 'U-057'],
    ['976-2', '- +\n> q\n  ::: w\n  :::\n', '- > q\n  ::: w\n  :::\n', 'U-017'],
    ['979', '- +\n> q\n  ^ cap\n', '- > q\n  ^ cap\n', 'U-017'],
    ['flush-left caption', '- +\n> q\n^ cap\n', '- > q\n  ^ cap\n', 'U-017'],
    ['closed code before text', '| `b` c\\|\n', '| `b` c\\| |\n', 'U-057']
  ] as const)('preserves the complete HTML of %s', (_name, input, output, entry) => {
    const result = upgrade(input)
    expect(result.output).toBe(output)
    expect([...new Set(result.records.map(record => record.entry))]).toEqual([entry])
    expect(result.check).toBe('pass')
    expect(canWriteUpgrade(result)).toBe(true)
    expect(compareHtmlExact(html01(input), html02(result.output, false)).equal).toBe(true)
  })
})
