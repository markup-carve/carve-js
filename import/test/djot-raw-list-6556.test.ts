import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { roundTrip } from '../scripts/roundtrip-harness.ts'

describe('Djot raw-only paragraphs in lists', () => {
  it.each(['a_b', 'custom', 'x-y'])('keeps raw format %s inline in tight and loose lists', format => {
    const raw = `\`x\`{=${format}}`
    for (const input of [
      `- ${raw}\n`,
      `- ${raw}\n- y\n`,
      `- ${raw}\n- \`z\`{=${format}}\n`,
      `- ${raw}\`z\`{=${format}}\n`,
      `- ${raw} \`z\`{=${format}}\n`,
      `- ${raw}\n\n- y\n`,
      `> - ${raw}\n> - y\n`,
    ]) {
      const source = importDocument(input, { from: 'djot' }).source
      expect(source).toContain(raw)
      expect(source).not.toContain('```=html')
      if (!input.includes('\n\n')) expect(source).not.toContain(`${raw}\n\n- y`)
    }
  })

  it('keeps a tight list on a hard break and round-trips the raw paragraph', () => {
    const raw = '- `x`{=html}\n- y\n'
    const imported = importDocument(raw, { from: 'djot' })
    expect(imported.source).toBe(raw)
    expect(roundTrip(imported.source).equal).toBe(true)
    const hard = '- `x`{=html}\\\n  `y`{=html}\n- z\n'
    expect(importDocument(hard, { from: 'djot' }).source).not.toContain('\n\n- z')
    const spaced = '- `x`{=html}\u00a0\n- y\n'
    const source = importDocument(spaced, { from: 'djot' }).source
    expect(source).not.toContain('\n\n- y')
    expect(roundTrip(source).equal).toBe(true)
  })

  it.each(['a.b', 'é', 'html+foo'])('keeps invalid raw format %s from loosening a list', format => {
    const source = importDocument(`- \`x\`{=${format}}\n- y\n`, { from: 'djot' }).source
    expect(source).not.toContain('\n\n- y')
  })
})
