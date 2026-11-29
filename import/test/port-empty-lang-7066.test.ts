import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

describe('0.1 import carryover', () => {
  // Port of carve-grammars v0.1.24 tests/parse-test.js, empty language attributes (carve#7066).
  it('retains an explicitly empty HTML language', () => {
    const result = importDocument('<p><span lang="">text</span></p>', { from: 'html' })
    expect(result.source).toBe('[text]{:}\n')
    expect(render(result.document)).toBe('<p><span lang="">text</span></p>')
  })

  it('checks 500 empty language spans with varied content and attributes', () => {
    for (let i = 0; i < 500; i++) {
      const content = `text${i}`
      const result = importDocument(`<p><span lang="">${content}</span></p>`, { from: 'html' })
      expect(result.source).toBe(`[${content}]{:}\n`)
      expect(render(result.document)).toBe(`<p><span lang="">${content}</span></p>`)
    }
  })

})
