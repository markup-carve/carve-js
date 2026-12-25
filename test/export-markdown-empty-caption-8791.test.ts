// carve#8791
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('a caption without visible text writes nothing in the Markdown export', () => {
  it.each([
    ['> q\n^ {% only a comment %}\n\nx\n\n> > q\n> ^ `y`{=latex}\n>\n> x\n', '> q\n\nx\n\n> > q\n>\n> x\n'],
    ['| a |\n^ {% c %}\n\nx\n', '|  |\n| --- |\n| a |\n\nx\n'],
    ['```\na\n```\n^ %% c\n\nx\n', '```\na\n```\n\nx\n'],
    ['![a](b)\n^ {% c %}\n\nx\n', '![a](b)\n\nx\n'],
    ['> q\n^ c {% c %}\n\nx\n', '> q\n\nc\n\nx\n'],
  ])('writes %j', (source, expected) => {
    expect(toMarkdown(parse(source)).output).toBe(expected)
  })
})
