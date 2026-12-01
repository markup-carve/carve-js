import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('drops the opening fence indent from each GFM math-flow line (carve-js#5984)', () => {
  expect(importDocument('- a\n\n    $$\n    x\n    y\n    $$\n', { from: 'gfm', math: true }).source)
    .toBe('- a\n\n  $$`x\n  y`\n')
  expect(importDocument('  $$\n    x\n  y\n  $$\n', { from: 'gfm', math: true }).source)
    .toBe('$$`  x\ny`\n')
  expect(importDocument('$$\nx\ny\n$$\n', { from: 'gfm', math: true }).source)
    .toBe('$$`x\ny`\n')
  expect(importDocument('  $$\n\tx\n  $$\n', { from: 'gfm', math: true }).source)
    .toBe('$$`  x`\n')
  expect(importDocument('>  $$\n> \tx\n>  $$\n', { from: 'gfm', math: true }).source)
    .toBe('> $$` x`\n')
  expect(importDocument('  $$  \n  x\n  $$\n', { from: 'gfm', math: true }).source)
    .toBe('$$`x`\n')
  expect(importDocument('  $$\t\n  x\n  $$\n', { from: 'gfm', math: true }).source)
    .toBe('$$`x`\n')
  // C2-M-117 drops whitespace at the edges of a multi-line imported math value.
  expect(importDocument('  $$\n   a\n  b \n  $$\n', { from: 'gfm', math: true }).source)
    .toBe('$$`a\nb`\n')
})
