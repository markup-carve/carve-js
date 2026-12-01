import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'

describe('terminal blank lines in quoted lists (carve-js#5982)', () => {
  for (const from of ['gfm', 'markdown'] as const) {
    it(`${from}: a different list after a blank quote line leaves the earlier list tight`, () => {
      expect(importDocument('> - a\n> - b\n>\n> 1. **t**\n', { from }).source)
        .toBe('> - a\n> - b\n>\n> . *t*\n')
    })

    it(`${from}: a blank between items of one list still makes it loose`, () => {
      expect(importDocument('> - a\n>\n> - b\n', { from }).source)
        .toBe('> - a\n>\n> - b\n')
    })
  }
})
