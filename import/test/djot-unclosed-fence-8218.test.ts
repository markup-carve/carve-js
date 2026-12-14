import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('Djot unclosed fences in containers', () => {
  it('uses the final whitespace line once before the generated closer', () => {
    for (const [prefix, body] of [['- ', '  '], ['> ', '> ']] as const) {
      for (let blanks = 1; blanks <= 3; blanks++) {
        const input = `${prefix}\`\`\`\n${body}x\n${`${body}\n`.repeat(blanks)}`
        const output = importDocument(input, { from: 'djot' }).source
        expect(output).toBe(`${prefix}\`\`\`\n${body}x\n${(prefix === '> ' ? '>\n' : '\n').repeat(blanks - 1)}${body}\`\`\`\n`)
      }
    }
    expect(importDocument('```\nx\n \n', { from: 'djot' }).source).toBe('```\nx\n \n```\n')
  })
})
