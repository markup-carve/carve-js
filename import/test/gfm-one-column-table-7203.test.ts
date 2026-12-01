import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve#7203: GFM table markers without pipes', () => {
  it('keeps left and center aligned one-column tables', () => {
    expect(importDocument('foo\n:---\nbar\n', { from: 'gfm' }).source).toBe('|={<} foo |\n| bar |\n')
    expect(importDocument('foo\n:-:\nbar\n', { from: 'gfm' }).source).toBe('|={~} foo |\n| bar |\n')
  })

  it('keeps a setext heading when the delimiter has no alignment colon', () => {
    expect(importDocument('foo\n---\nbar\n', { from: 'gfm' }).source).toBe('== foo\n\nbar\n')
  })

  it('keeps one-column tables inside quotes and lists', () => {
    expect(importDocument('> foo\n> :---\n> bar\n', { from: 'gfm' }).source)
      .toBe('> |={<} foo |\n> | bar |\n')
    expect(importDocument('- foo\n  :---\n  bar\n', { from: 'gfm' }).source)
      .toBe('- |={<} foo |\n  | bar |\n')
  })
})
