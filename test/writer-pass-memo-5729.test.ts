import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'

const unit = '\\[^[\\`[`[[^]\\[]][]\\['
const stageBUnit = '\\[^[\\`[`[[^]\\[]][]['

// C2-W-088 Stage B: the verified form leaves the final nonopening bracket bare in each container.
describe('C2-W-088: the carve-php#6119 paragraph takes its verified spelling (carve-js#5729)', () => {
  const repeated = `${unit}\n\n`.repeat(200)
  const stageBRepeated = `${stageBUnit}\n\n`.repeat(200)
  it.each([
    ['one paragraph', `${unit}\n`, `${stageBUnit}\n`],
    ['200 paragraphs', repeated, stageBRepeated.slice(0, -1)],
    ['in a quote', `> ${unit}\n`, `> ${stageBUnit}\n`],
    ['in a list item', `- ${unit}\n`, `- ${stageBUnit}\n`],
    ['beside a definition', `${unit}\n\n[x]: /u\n`, `${stageBUnit}\n\n[x]: /u\n`],
  ])('%s', (_, source, expected) => {
    const out = formatWithDiagnostics(source)
    expect(out.diagnostics).toEqual([])
    expect(out.source).toBe(expected)
    expect(treesEqual(parse(out.source), parse(source))).toBe(true)
    expect(formatWithDiagnostics(out.source).source).toBe(out.source)
  })
})
