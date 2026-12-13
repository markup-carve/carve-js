import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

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
})
