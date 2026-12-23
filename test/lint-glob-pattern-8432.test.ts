// C2-W-139: the lint reads each table pattern with the character classes of the spec, U+FEFF included.
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

const CASES: [string, number][] = [['*.\ufeff*.a', 0], ['*.,*.a', 1], ['*.\ufeff,*.a', 1], ['*. ,*.a', 1]]

describe('glob-shaped-strong', () => {
  it.each(CASES)('reports %j %i times', (source, count) => {
    expect(lint(source).filter((entry) => entry.code === 'glob-shaped-strong')).toHaveLength(count)
  })
})
