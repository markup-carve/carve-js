import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'
import { format, parse, write } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

const lineBlock = (lines: readonly string[]): string => {
  const escaped = lines.map((line) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
  return `<div class="line-block"><p>${escaped.join('<br>')}</p></div>`
}

const imported = (lines: readonly string[]): string => {
  const result = importDocument(lineBlock(lines), { from: 'html' })
  expect(result.diagnostics).toEqual([])
  return result.source
}

describe('C2-W-092: a line of a line block the bare parse opened is no block opener (carve#7983)', () => {
  it('keeps a list marker on a later paragraph line bare', () => {
    expect(format('\\::: |\n- x\n')).toBe('\\::: |\n- x\n')
    expect(write(parse('\\::: |\n- x\n'))).toBe('\\::: |\n- x\n')
    expect(format('> \\::: |\n> - x\n')).toBe('> \\::: |\n> - x\n')
    expect(format('::: note\n\\::: |\n- x\n1. y\n:::\n')).toBe('::: note\n\\::: |\n- x\n1. y\n:::\n')
  })

  it('imports the lines of the fuzz find with no backslash before the list markers', () => {
    expect(imported(['::: |', '- %% empty', '- not a list', '%% text, not a comment'])).toBe(
      '::: line-block\n\\::: |\\\n- \\%% empty\\\n- not a list\\\n\\%% text, not a comment\n:::\n')
  })

  it('still escapes a line that would interrupt the paragraph, as a fence run or a table row', () => {
    expect(imported(['::: |', '```', '| b |'])).toBe('::: line-block\n\\::: |\\\n\\```\\\n\\| b |\n:::\n')
  })
})

describe('C2-W-088: a brace the parse holds as a braced comment reports `{%` (carve#7984)', () => {
  it('escapes no brace beside the comment openers', () => {
    expect(imported(['{}}', '``}`*`{%{*%}', '``}`*`{%{*%}'])).toEqual(writtenAs(
      '::: line-block\n{}}\\\n\\`\\`}\\`\\*\\`\\{%{\\*%}\\\n\\`\\`}\\`\\*\\`\\{%{\\*%}\n:::\n'))
  })

  it('locates a text whose place the bare parse read into a code span', () => {
    expect(imported(['`a`{%{*%}', '{*'])).toBe('::: line-block\n\\`a\\`\\{%{*%}\\\n{*\n:::\n')
  })
})
