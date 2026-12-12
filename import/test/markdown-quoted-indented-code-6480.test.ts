import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it.each(['markdown', 'gfm'] as const)('joins indented code after a quoted fence in %s', from => {
  const input = '> ```\n    x\n    y\n'
  expect(importDocument(input, { from }).source).toBe('> ```\n> ```\n\n```\nx\ny\n```\n')
})

it.each(['markdown', 'gfm'] as const)('joins the same run with CRLF source in %s', from => {
  expect(importDocument('> ```\r\n    x\r\n    y\r\n', { from }).source)
    .toBe('> ```\n> ```\n\n```\nx\ny\n```\n')
})

it.each(['markdown', 'gfm'] as const)('joins the same run with lone CR source in %s', from => {
  expect(importDocument('> ```\r    x\r    y\r', { from }).source)
    .toBe('> ```\n> ```\n\n```\nx\ny\n```\n')
})

it.each(['markdown', 'gfm'] as const)('keeps separated fenced blocks separate in %s', from => {
  const input = '```\nx\n```\n\n```\ny\n```\n'
  expect(importDocument(input, { from }).source).toBe('```\nx\n```\n\n```\ny\n```\n')
})

it('joins the run when an earlier GFM footnote renders its code at the end', () => {
  const input = '[^x]:\n        foot\n\n> ```\n    a\n    b\n\nref[^x]\n'
  const output = importDocument(input, { from: 'gfm' }).source
  expect(output).toContain('```\na\nb\n```')
})

it('joins the run when an unreferenced GFM footnote renders its code at the end', () => {
  const input = '[^x]:\n        foot\n\n> ```\n    a\n    b\n'
  expect(importDocument(input, { from: 'gfm' }).source).toContain('```\na\nb\n```')
})

it('joins the run after an escaped footnote label', () => {
  const input = '[^a\\]]:\n        one\n\n> ```\n    x\n    y\n'
  expect(importDocument(input, { from: 'gfm' }).source).toContain('```\nx\ny\n```')
})

it('joins the run after a duplicate footnote definition with code', () => {
  const input = '[^x]:\n        first\n\n[^x]:\n        duplicate\n\n> ```\n    x\n    y\n'
  expect(importDocument(input, { from: 'gfm' }).source).toContain('```\nx\ny\n```')
})

it('joins the run after numeric unreferenced GFM footnotes', () => {
  const input = '[^2]:\n        second\n\n[^1]:\n        first\n\n> ```\n    x\n    y\n'
  expect(importDocument(input, { from: 'gfm' }).source).toContain('```\nx\ny\n```')
})

it('joins code inside an enclosing footnote after a nested definition', () => {
  const input = '[^o]: outer\n\n    [^i]: inner\n\n    > ```\n        x\n        y\n'
  expect(importDocument(input, { from: 'gfm' }).source).toContain('  ```\n  x\n  y\n  ```')
})

it('keeps separated code in the winning nested duplicate footnote', () => {
  const input = '[^x]: outer\n\n    [^x]: inner\n\n        > ```\n            a\n\n' +
    '        [a]: /url\n\n            b\n\n    > ```\n        c\n        d\n'
  expect(importDocument(input, { from: 'gfm' }).source)
    .toContain('  ```\n  a\n  ```\n\n  ```\n  b\n  ```')
})
