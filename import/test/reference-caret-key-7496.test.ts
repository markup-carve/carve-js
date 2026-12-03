import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('C2-W-056: an HTML reference whose key starts with a caret keeps its definition (carve#7496)', () => {
  it.each([
    ['<p><a href="/o" data-carve-ref="^x">t</a></p>', '[t][ ^x]\n\n[ ^x]: /o\n'],
    ['<p>a <img src="/o" alt="t" data-carve-ref="^x"></p>', 'a ![t][ ^x]\n\n[ ^x]: /o\n'],
    ['<p><a href="/o" data-carve-ref="a\\">t</a></p>', '[t][a\\ ]\n\n[a\\ ]: /o\n'],
  ])('%s', (html, source) => {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
  })
})
