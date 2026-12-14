import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const imported = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#6609: table note label repair stays in the body', () => {
  it('keeps the ticket reproduction frontmatter unchanged', () => {
    expect(imported("---\nt: '[^a|b]'\n---\n\n[^a|b]: Note.\n\n| T[^a\\|b] |\n|---|\n"))
      .toBe("---\nt: '[^a|b]'\n---\n\n|= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n")
  })

  it('keeps 1,000 note-like metadata values across labels, keys, and body context', () => {
    for (let n = 0; n < 1000; n++) {
      const label = `a${n}|b`
      const key = `field${n % 7}`
      const metadata = `[^${label}] and [^other|${n}]`
      const lead = n % 2 === 0 ? '' : 'Before.\n\n'
      const input = `---\n${key}: '${metadata}'\n---\n\n${lead}[^${label}]: Note.\n\n| T[^a${n}\\|b] |\n|---|\n`
      const result = imported(input)
      expect(result, `variant ${n}`).toContain(`${key}: '${metadata}'`)
      expect(result, `variant ${n}`).toContain(`[^a${n}%7Cb]`)
    }
  })
})
