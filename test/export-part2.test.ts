import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { importDocument } from '../import/src/index.ts'
import { toAnsi, toMarkdown, toPlainText } from '../public/export.ts'

const md = (source: string): string => toMarkdown(parse(source)).output

describe('released export behavior, batch two', () => {
  // Port of 0.1.17 test/issue-3695-3696-markdown-label-brackets.test.ts.
  it('keeps a Markdown link when an unresolved cross-reference has a bracket (carve#7035)', () => {
    const source = '[a </#x]> b](u)\n'
    const output = md(source)
    expect(output).toBe('[a </#x\\]> b](u)\n')
    expect(render(importDocument(output, { from: 'gfm' }).source)).toBe(render(source))
    const escapedKey = '[a </#x\\]> b](u)\n'
    expect(render(importDocument(md(escapedKey), { from: 'gfm' }).source)).toBe(render(escapedKey))
    for (let index = 0; index < 100; index++) {
      for (let shift = 0; shift < 5; shift++) {
        const source = `[a${index} </#x${shift}]> b](u)\n`
        expect(md(source), source).toBe(`[a${index} </#x${shift}\\]> b](u)\n`)
      }
    }
  })

  // Port of 0.1.17 test/markdown-fence-info-backticks.test.ts.
  it('separates a tilde fence from a tilde language (carve#7112)', () => {
    const tree = parse('```\nbody\n```\n\nafter\n')
    const code = tree.children[0]
    if (code?.type !== 'code_block') throw new Error('expected code block')
    code.syntax = '~x'
    code.title = [{ type: 'text', value: 'a`b' }]
    const output = toMarkdown(tree).output
    expect(output).toBe('~~~ ~x "a`b"\nbody\n~~~\n\nafter\n')
    const readBack = importDocument(output, { from: 'gfm' }).document
    expect(readBack.children).toMatchObject([{ type: 'code_block', syntax: '~x', value: 'body\n' },
      { type: 'paragraph' }])
    for (let index = 0; index < 100; index++) {
      for (let length = 1; length <= 5; length++) {
        code.syntax = `${'~'.repeat(length)}lang${index}`
        expect(toMarkdown(tree).output.startsWith(`~~~ ${code.syntax} "a\`b"\n`)).toBe(true)
      }
    }
  })

  // Port of 0.1.17 test/unresolved-footnote-keeps-attribute-run.test.ts.
  it('keeps visible unresolved footnote attributes in plain and ANSI (carve#7037)', () => {
    expect(toPlainText(parse('x[^n]{.c}\n')).output).toBe('x[^n]{.c}\n')
    expect(toAnsi(parse('x[^n]{.c}\n')).output).toBe('x[^n]{.c}\n')
    expect(toAnsi(parse('x[^n]{foo="a\x1b[31mb"}\n')).output).not.toContain('\x1b[31m')
    for (let index = 0; index < 100; index++) {
      for (let shift = 0; shift < 5; shift++) {
        const source = `x[^n${index}]{.c${shift}}\n`
        const expected = source
        expect(toPlainText(parse(source)).output, source).toBe(expected)
        expect(toAnsi(parse(source)).output, source).toBe(expected)
      }
    }
  })
})
