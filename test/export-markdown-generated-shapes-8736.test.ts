// carve#8736: Markdown export of a fence behind a tab, raw HTML that starts with empty lines and a delimiter row behind
// a dropped line.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output
const code = { type: 'code_block', value: '\t```\nx\n' }

describe('generated shapes of carve#8736', () => {
  it.each([
    ['a list item', { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [
      { type: 'list_item', children: [code] }] }, '- ````\n  \t```\n  x\n  ````\n'],
    ['a quote', { type: 'block_quote', children: [code] }, '> ````\n> \t```\n> x\n> ````\n'],
    ['no container', code, '```\n\t```\nx\n```\n'],
  ])('writes a fence that a tab and three backticks do not close, in %s', (_, block, expected) => {
    expect(toMarkdown({ type: 'document', astVersion: '3.0', children: [block] } as DocumentNode).output).toBe(expected)
  })

  it.each([
    ['a\n\n```=html\n\n\n<b>\n```\n\nb\n', 'a\n\n&lt;b&gt;\n\nb\n'],
    ['a\n\n```=html\n\n\n```\n\nb\n', 'a\n\nb\n'],
  ])('leaves out the empty lines at the start of raw HTML: %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })

  it.each([
    ['`y`{=latex}\n:-:\n', ':-:\n'],
    ['a|b\n`y`{=latex}\n:-:|:-:\n', 'a|b\n:-:\\|:-:\n'],
    ['a\n`y`{=latex}\n:-:\n', 'a\n\\:-:\n'],
  ])('escapes a delimiter row by the line written above it: %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
