import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('combined stars outside words (carve#7225)', () => {
  it('writes the reported combined mark', () => {
    expect(markdown('/*x*/')).toBe('***x***\n')
  })

  it('keeps the combined run across 1000 content variants', () => {
    const starts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
    const middles = ['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't']
    const ends = ['u', 'v', 'w', 'x', 'y', 'z', 'A', 'B', 'C', 'D']
    let checked = 0
    for (const a of starts) for (const b of middles) for (const c of ends) {
      expect(markdown(`/*${a}${b}${c}*/`)).toBe(`***${a}${b}${c}***\n`)
      checked++
    }
    expect(checked).toBe(1000)
  })

  it.each([
    ['> /*x*/', '> ***x***\n'],
    ['- /*x*/', '- ***x***\n'],
    ['before /*x*/ after', 'before ***x*** after\n'],
    ['/*x*/ and /*y*/', '***x*** and ***y***\n'],
  ])('keeps combined marks in containers and with siblings: %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
