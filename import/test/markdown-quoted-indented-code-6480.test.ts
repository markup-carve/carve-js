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
