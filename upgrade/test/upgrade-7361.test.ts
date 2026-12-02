import { describe, expect, it } from 'vitest'
import { canWriteUpgrade, upgrade } from '../src/upgrade.ts'

describe('carve#7361 upgrade rows', () => {
  it.each([
    [':_[x]\n', '[x]{.ext-_}\n'],
    [':a_[x]{#i}\n', '[x]{.ext-a_ #i}\n'],
    [':a_[x]{#i}{.foo}\n', '[x]{.ext-a_ #i}{.foo}\n'],
    [':a_[x]{title="a}b"}\n', '[x]{.ext-a_ title="a}b"}\n'],
    [':a-[x]{.blue}\n', '[x]{.ext-a- .blue}\n'],
    ['before :a_[:b-[x]] after\n', 'before [[x]{.ext-b-}]{.ext-a_} after\n'],
    ['before :a_[x] and :b-[y]\n', 'before [x]{.ext-a_} and [y]{.ext-b-}\n'],
  ])('rewrites a trailing extension suffix in %s', (source, output) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect(result.records.some((record) => record.entry === 'U-446')).toBe(true)
    expect(canWriteUpgrade(result)).toBe(true)
  })

  it('reports the glued opener inside a multiline code span', () => {
    const source = 'a `x\n:::note\ny`\n'
    const result = upgrade(source)
    expect(result.output).toBe(source)
    expect(result.check).toBe('mismatch')
    expect(result.records).toContainEqual(expect.objectContaining({ entry: 'U-447', class: 'report', line: 2,
      range: { startOffset: 5, endOffset: 12 } }))
    expect(result.records.some((record) => record.status === 'no mapped row')).toBe(false)
    expect(canWriteUpgrade(result)).toBe(false)
  })

  it('reports the same opener inside the quoted list replay source', () => {
    const source = '> - a\n>     - cild\n>       ``* `\n>       :::x\n>       ```\n>   ~~~\nafter\n'
    const result = upgrade(source)
    expect(result.records).toContainEqual(expect.objectContaining({ entry: 'U-447', class: 'report', line: 4,
      range: { startOffset: 41, endOffset: 45 } }))
    expect(result.records.some((record) => record.status === 'no mapped row')).toBe(false)
  })

  it('reports an opener more than five lines into the old code span', () => {
    const source = 'a `x\nfoo\nfoo\nfoo\nfoo\nfoo\nfoo\n:::note\ny`\n'
    const result = upgrade(source)
    expect(result.records).toContainEqual(expect.objectContaining({ entry: 'U-447', class: 'report', line: 8 }))
    expect(result.records.some((record) => record.status === 'no mapped row')).toBe(false)
  })

  it('reports an opener on a CR-only line in an old code span', () => {
    const source = 'a `x\r:::note\ry`\r'
    const result = upgrade(source)
    expect(result.records).toContainEqual(expect.objectContaining({ entry: 'U-447', class: 'report', line: 2,
      range: { startOffset: 5, endOffset: 12 } }))
    expect(result.records.some((record) => record.status === 'no mapped row')).toBe(false)
  })

  it('places the report at the opening marker when its name repeats on the line', () => {
    const source = 'a `x\n:::note :::note\ny`\n'
    const result = upgrade(source)
    expect(result.records).toContainEqual(expect.objectContaining({ entry: 'U-447', class: 'report', line: 2,
      range: { startOffset: 5, endOffset: 12 } }))
  })
})
