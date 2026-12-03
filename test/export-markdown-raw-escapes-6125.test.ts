import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('Markdown export escapes paragraph and raw HTML markers (carve#6125)', () => {
  it.each([
    ['\\| a \\|\n\\| \\-\\-\\- \\|', '\\| a |\n\\| --- |\n'],
    ['a \\| b\n\\-\\-\\-\\|\\-\\-\\-', 'a | b\n---\\|---\n'],
    ['a\n\\:-:', 'a\n\\:-:\n'],
    ['a\n\\-\\-\\-\\|', 'a\n---\\|\n'],
    ['\\| a \\| b\n\\| \\-\\-\\- \\| \\-\\-\\- \\|', '\\| a | b\n\\| --- | --- |\n'],
  ])('keeps table-shaped paragraph text as paragraphs: %j', (source, expected) => {
    const output = markdown(source)
    expect(output).toBe(expected)
    expect(render(importDocument(output, { from: 'gfm' }).source)).toBe(render(source))
  })

  it('escapes Markdown in a raw HTML block', () => {
    expect(markdown('```=html\n<p>\n# x\n- y\n</p>\n```')).toBe('&lt;p&gt;\n\\# x\n\\- y\n&lt;/p&gt;\n')
  })

  it('escapes raw rules, pipes, and emphasis', () => {
    expect(markdown('```=html\n***\n| a |\n*x*\n```')).toBe('\\*\\*\\*\n\\| a |\n\\*x\\*\n')
    expect(markdown('```=html\na | b\n---|---\n```')).toBe('a | b\n---\\|---\n')
  })

  it('escapes a lone marker after a blank raw line', () => {
    expect(markdown('```=html\na\n\n+\nb\n```')).toBe('a\n\n\\+\nb\n')
    expect(markdown('```=html\na\n \t\n+\n```')).toBe('a\n\n\\+\n')
  })

  it('escapes Markdown in inline raw HTML', () => {
    expect(markdown('a `*x*`{=html} b')).toBe('a \\*x\\* b\n')
    expect(markdown('a `_x_`{=html} b')).toBe('a \\_x\\_ b\n')
  })

  it('keeps a raw HTML block inside a task item', () => {
    const source = '- [ ] task\n\n  ```=html\n  <p>\n  # x\n  - y\n  </p>\n  ```'
    expect(markdown(source)).toBe('- [ ] task\n\n  &lt;p&gt;\n  \\# x\n  \\- y\n  &lt;/p&gt;\n')
  })

  it('keeps a four-space raw line out of an indented code block', () => {
    expect(markdown('```=html\n    indented\n```')).toBe('indented\n')
  })
})
