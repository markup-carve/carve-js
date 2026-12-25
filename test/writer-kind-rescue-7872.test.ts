import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

describe('C2-W-088: the kind rescue (carve#7872)', () => {
  it('imports text the fallback pairs without loss', () => {
    const result = importDocument('<p>&lt;/#a&gt; &lt;/#b&gt; &lt;/#c&gt;</p>', { from: 'html' })
    expect(result.source).toEqual(writtenAs('\\<\\/\\#a> \\<\\/\\#b> \\<\\/\\#c>\n'))
    expect(result.diagnostics.filter((entry) => entry.channel === 'render-loss')).toEqual([])
  })

  it('leaves a source-backed group to its authored-block fallback first', () => {
    const input = '``a[\\`a]()a`\n'
    const result = formatWithDiagnostics(input)
    expect(result.source).toBe(input)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), parse(input))).toBe(true)
  })
})
