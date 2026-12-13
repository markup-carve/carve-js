// carve#8198: arrow and comparison runs that 0.1 read differently from C2-I-115 and C2-I-117.
import { describe, expect, it } from 'vitest'
import { canWriteUpgrade, upgrade } from '../src/index.ts'

const rewrites: [string, string][] = [
  ['a <=> b\n', 'a ⇔ b\n'],
  ['text\n>>= operator\n', 'text\n>≥ operator\n'],
  ['# a <=> b\n', '# a ⇔ b\n'],
  ['# x <==b and y<=>z\n', '# x <==b and y⇔z\n'],
  ['a<---b\n\n<--->\n', 'a<—b\n\n<—>\n'],
  ['x <<= 1 and y >== 2\n', 'x <≤ 1 and y ≥= 2\n'],
  ['a <=> b `x <=> y`\n\nc >>= d\n', 'a ⇔ b `x <=> y`\n\nc >≥ d\n'],
  ['a---->b\n\nc ===> d\n', 'a––>b\n\nc =⇒ d\n'],
  ['`x <=>\ny` and a <=> b\n', '`x <=>\ny` and a ⇔ b\n'],
  ['a <=> b\n\n```\nx <=> y\n```\n', 'a ⇔ b\n\n```\nx <=> y\n```\n'],
]

describe('U-450 writes the characters 0.1 wrote for a differing run', () => {
  it.each(rewrites)('%j becomes %j and keeps the 0.1 HTML', (source, output) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect(result.records.some((record) => record.entry === 'U-450')).toBe(true)
    expect(canWriteUpgrade(result)).toBe(true)
  })

  it('leaves runs that read the same in both versions', () => {
    const source = 'a <-- b --> c <= d >= e -> f => g\n'
    const result = upgrade(source)
    expect(result.output).toBe(source)
    expect(result.records.some((record) => record.entry === 'U-450')).toBe(false)
  })

  it('leaves a single escapable run to U-430', () => {
    const result = upgrade('a<---b\n')
    expect(result.output).toBe('a\\<---b\n')
    expect(result.records.some((record) => record.entry === 'U-450')).toBe(false)
  })
})
