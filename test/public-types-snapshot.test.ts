// The public types of every package entry against a committed report (carve-js#6477). After an intended change to
// the public API, regenerate it with `npx vitest run test/public-types-snapshot.test.ts -u` and review the diff.
import { describe, expect, it } from 'vitest'
import { publicApiReport } from '../scripts/public-api-report.ts'

describe('the public types', () => {
  const report = publicApiReport()

  it('match the committed report', async () => {
    await expect(report).toMatchFileSnapshot('./__snapshots__/public-api.txt')
  })

  it('reach no writer internals (carve-js#6472)', () => {
    expect(report).not.toMatch(/\b(LayoutEntry|WriterFacts)\b/u)
  })

  it('mark the staged calls (carve-js#6473)', () => {
    for (const name of ['createStreamingSession', 'smartTypographyTree']) {
      expect(report).toMatch(new RegExp(`function ${name}[^\\n]*\\n(?:function ${name}[^\\n]*\\n)*  @experimental`, 'u'))
    }
  })

  it('carry no identity sidecar (carve-js#6475)', () => {
    expect(report).not.toMatch(/\bNodeIdentitySidecar\b|\bidentity: /u)
  })
}, 600_000)
