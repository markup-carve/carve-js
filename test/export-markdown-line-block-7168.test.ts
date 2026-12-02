import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const NBSP = '\u00a0'

describe('line-block leading content after an inline comment (carve#7168)', () => {
  it.each([
    ['::: |\n{%x%} y\n:::', `${NBSP}y\n`, `<div class="line-block">\n  <p>&nbsp;y</p>\n</div>`],
    ['::: |\n{%x%}{%z%}\ty\n:::', `${NBSP.repeat(4)}y\n`, `<div class="line-block">\n  <p>${'&nbsp;'.repeat(4)}y</p>\n</div>`],
    ['::: |\n{%x%}  y\n:::', `${NBSP.repeat(2)}y\n`, `<div class="line-block">\n  <p>&nbsp;&nbsp;y</p>\n</div>`],
  ])('keeps the leading columns for %j', (source, markdown, html) => {
    expect(toMarkdown(parse(source)).output).toBe(markdown)
    expect(render(source)).toBe(html)
  })

  it('keeps HTML and Markdown columns across 1,000 sibling shapes', () => {
    const comments = ['{%x%}', '{%xy%}', '{%x%}{%z%}', '{% %}', '{%x-y%}']
    const pads = [' ', '  ', '   ', '\t', ' \t']
    const words = ['y', 'a_b', '{*b*}', '`c`', '- x']
    const tails = ['', ' a', '  a', '\tq']
    const containers = [
      (line: string): string => `::: |\n${line}\n:::`,
      (line: string): string => `> ::: |\n> ${line}\n> :::`,
    ]
    let checked = 0
    for (const comment of comments) for (const pad of pads) for (const word of words) {
      for (const tail of tails) for (const container of containers) {
        const source = container(`${comment}${pad}${word}${tail}`)
        const html = render(source)
        const markdown = toMarkdown(parse(source)).output
        expect([...markdown].filter((char) => char === NBSP).length, source)
          .toBe((html.match(/&nbsp;/gu) ?? []).length)
        checked++
      }
    }
    expect(checked).toBe(1000)
  })
})
