// C2-W-075: the brace of a collapsed label takes no backslash, so the C2-W-146 escape before it stays.
import { describe, expect, it } from 'vitest'
import { format } from '../src/index.ts'

const CASES: [string, string][] = [
  ['^ ^[\\][^[{,]][]', '\\^ ^[\\][^[{,]][]'], ['\\^ ^[\\][^[{,]][]', '\\^ ^[\\][^[{,]][]'], ['|^[\\][^[{,]][]', '\\|^[\\][^[{,]][]'],
  ['**x** ^[\\][^[{,]][]', '\\*\\*x** ^[\\][^[{,]][]'], ['^ ^[\\][^[{*x]][]', '\\^ ^[\\][^[{*x]][]'],
  ['^ ^[\\][^[\\{,]][]', '\\^ ^[\\][^[\\{,]][]'],
]

describe('a collapsed reference whose label holds a brace', () => {
  it.each(CASES)('keeps the lint escape before it in %j', (source, expected) => {
    expect(format(source)).toBe(`${expected}\n`)
    expect(format(`${expected}\n`)).toBe(`${expected}\n`)
  })
})
