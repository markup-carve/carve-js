import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output
const readGfm = (output: string): string => render(importDocument(output, { from: 'gfm' }).source)

function checkReadback(source: string): void {
  expect(readGfm(markdown(source)), source).toBe(render(source))
}

describe('GFM escapes in Markdown export (carve#7216)', () => {
  it('restores the 0.1.17 spelling of the reported examples', () => {
    expect(markdown('|= `a\\|b` |= z |')).toBe('| `a\\\\|b` | z |\n| --- | --- |\n')
    expect(markdown('/x/_y\nz_ w')).toBe('*x*\\_y\nz\\_ w\n')
    checkReadback('|= `a\\|b` |= z |')
    checkReadback('/x/_y\nz_ w')
  })

  it.each([
    '|= a\\|b |= z |',
    '|= /a\\|b/ |= z |',
    '|= `a\\|b` /x/ |= z |',
    '> /x/_y\n> z_ w',
  ])('keeps neighboring cell inlines and quote context for %j', (source) => {
    checkReadback(source)
  })

  it('preserves GFM readback for 1000 table and underscore variants', () => {
    const left = ['a', 'word', '3', 'é', 'x_', 'x*', 'x~', 'x.', 'q!', 'long']
    const right = ['b', 'tail', '4', 'é', '_x', '*x', '~x', '.x', '!q', 'end']
    const tableCells = [
      (value: string): string => `|= \`${value}\` |= z |`,
      (value: string): string => `|= z |= \`${value}\` |`,
      (value: string): string => `|= h |= z |\n| \`${value}\` | q |`,
      (value: string): string => `|= h |= z |\n| q | \`${value}\` |`,
      (value: string): string => `|= h |= z |= q |\n| q | \`${value}\` | r |`,
    ]
    const underscoreTexts = [
      (a: string, b: string): string => `/x/_${a}\n${b}_ w`,
      (a: string, b: string): string => `lead /x/_${a}\n${b}_ w`,
      (a: string, b: string): string => `/x/_${a}\n${b}_ w tail`,
      (a: string, b: string): string => `{*x*}_${a}\n${b}_ w`,
      (a: string, b: string): string => `> /x/_${a}\n> ${b}_ w`,
    ]
    let checked = 0
    for (const a of left) for (const b of right) {
      for (const cell of tableCells) {
        checkReadback(cell(`${a}\\|${b}`))
        checked++
      }
      for (const text of underscoreTexts) {
        checkReadback(text(a, b))
        checked++
      }
    }
    expect(checked).toBe(1000)
  })
})
