import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-rs 0.1.14 `carve migrate --from markdown`, with the 0.2 heading marker.
const cases: [string, string][] = [
  ['> text\n<br>\nmore\n', '> text\n> `<br>`{=html}\n> more\n'],
  ['- text\n<img src="u">\n', '- text\n  `<img src="u">`{=html}\n'],
  ['[^x]: text\n</b>\n', '[^x]: text\n  `</b>`{=html}\n'],
  ['> # H\n<br>\nmore\n', '> = H\n\n```=html\n<br>\nmore\n```\n'],
  ['> text\n<div>\nmore\n', '> text\n\n```=html\n<div>\nmore\n```\n'],
]

describe('carve#7503: Markdown import of a lazy line with one complete tag', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected) => {
    for (const from of ['gfm', 'markdown'] as const) {
      if (from === 'markdown' && input.startsWith('[^')) continue
      expect(importDocument(input, { from }).source).toBe(expected)
    }
  })
})
