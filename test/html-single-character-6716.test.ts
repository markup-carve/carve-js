// One-character texts skip the search of longer ones, and a list resumes behind each nested slot.
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/index.ts'
import { escapeCarrierText, escapeText } from '../src/html-attributes.ts'

describe('single characters in HTML text', () => {
  it.each([escapeText, escapeCarrierText])('%o escapes one character as it does inside a longer text', (escape) => {
    const different: number[] = []
    for (let code = 0; code <= 0xffff; code++) {
      const char = String.fromCharCode(code)
      if (`a${escape(char)}b` !== escape(`a${char}b`)) different.push(code)
    }
    expect(different).toEqual([])
    expect(escape('')).toBe('')
  })

  it('keeps the text around nested slots in order', () => {
    expect(render(parse('"a\' *b /c/ d* e /f/ "g"\n'))).toBe(
      '<p>“a’ <strong>b <em>c</em> d</strong> e <em>f</em> “g”</p>')
  })
})
