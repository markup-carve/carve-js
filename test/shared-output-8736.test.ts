import { describe, expect, it } from 'vitest'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse, render, renderDiff } from '../src/index.ts'

describe('the caption of a table in the change view', () => {
  const diff = (old: string, next: string): string => renderDiff(parse(old), parse(next), { rawHtml: true })

  it('ends at its own end tag, not at one of raw HTML in it', () => {
    const html = diff('| a |\n^ y', '| a |\n^ x `</caption>`{=html} w')
    expect(html.match(/w/gu)).toHaveLength(1)
    expect(html).toContain('<td>a</td>')
  })

  it('ends there with a table head and with a column group behind it', () => {
    for (const table of ['|= h |\n| a |', '{widths="20,80"}\n| a | b |', '{header-rows=1}\n| a |']) {
      expect(diff(`${table}\n^ y`, `${table}\n^ x \`</caption>\`{=html} w`).match(/ w/gu)).toHaveLength(1)
    }
  })
})

describe('a heading in a note that the profile leaves out', () => {
  it('is no target of a reference', () => {
    expect(render(parse('q[^f] [a][h]\n\n[^f]: = h'), { profile: 'comment' })).toBe('<p>q[^f] [a][h]</p>')
  })

  it('stays a target where a definition names its id', () => {
    expect(render(parse('q[^f] [a][h]\n\n[^f]: = h\n\n[h]: #h'), { profile: 'comment' })).toContain('<a href="#h"')
  })
})

describe('a denied autolink under the comment profile', () => {
  it('is its text in the exports', () => {
    const document = parse('<javascript:1>')
    const markdown = toMarkdown(document, { profile: 'comment' })
    expect(markdown.output).toBe('javascript:1\n')
    expect(markdown.diagnostics.map(({ code }) => code)).toEqual(['destination-denied'])
    expect(toAnsi(document, { profile: 'comment' }).output).toBe('javascript:1\n')
    expect(toPlainText(document, { profile: 'comment' }).output).toBe('javascript:1\n')
  })

  it('keeps its link elsewhere', () => {
    expect(toMarkdown(parse('<javascript:1>')).output).toBe('[javascript:1]()\n')
    expect(toMarkdown(parse('<https://a.b>'), { profile: 'comment' }).output).toBe('<https://a.b>\n')
  })
})

describe('a block in a Markdown table cell', () => {
  const claimed = { extensions: listTable().extensions }

  it('writes a nested list table as one line, claimed or not', () => {
    const source = '::: list-table\n- - ::: list-table\n    - - a\n      - b\n    :::\n:::'
    for (const document of [parse(source), parse(source, claimed)]) {
      expect(toMarkdown(document).output).toBe('|  |\n| --- |\n| a b |\n')
    }
  })

  it('separates the lines of a line block with a break', () => {
    const source = '::: list-table\n- - ::: |\n    a\n    b\n    :::\n:::'
    for (const document of [parse(source), parse(source, claimed)]) {
      expect(toMarkdown(document).output).toBe('|  |\n| --- |\n| a<br>b |\n')
    }
    expect(toMarkdown(parse('::: |\na\nb\n:::')).output).toBe('a\\\nb\n')
  })
})
