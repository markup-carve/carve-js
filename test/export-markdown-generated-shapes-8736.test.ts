// carve#8736: Markdown export of a fence behind a tab.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { toMarkdown } from '../src/export/index.ts'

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
})
