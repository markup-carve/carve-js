import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// CommonMark 0.31 lets an ordered list interrupt a paragraph when its start number is 1, however it is written.
describe('an ordered list with start number 1 written with leading zeros interrupts a paragraph', () => {
  it.each(['markdown', 'gfm'] as const)('%s', from => {
    expect(importDocument('a\n01. x\n', { from }).source).toBe('a\n\n. x\n')
    expect(importDocument('a\n001) x\n', { from }).source).toBe('a\n\n. x\n')
    expect(importDocument('> a\n> 01. x\n', { from }).source).toBe('> a\n>\n> . x\n')
  })

  it.each(['markdown', 'gfm'] as const)('%s keeps other numbers and empty items in the paragraph', from => {
    expect(importDocument('a\n02. x\n', { from }).source).toBe('a\n02. x\n')
    expect(importDocument('a\n010. x\n', { from }).source).toBe('a\n010. x\n')
    expect(importDocument('a\n01.\n', { from }).source).toBe('a\n01.\n')
  })
})
