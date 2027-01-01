// A text that spells a quoted attribute keeps its quote and the link behind it in a write from the tree (C2-W-088).
import { describe, expect, it } from 'vitest'
import { parse, render, writeWithDiagnostics } from '../public/index.ts'

describe.each([['single', "'"], ['double', '"']])('a %s quote in a text that spells an attribute', (_, quote) => {
  const text = `a {k=\\${quote}{${quote}}^[%%[^][]`

  it.each([
    ['a paragraph', `${text}\n`], ['a cell', `| ${text} |\n`], ['a heading', `= ${text}\n`], ['a term', `:: ${text}\n: x\n`],
    ['a caption', `| a |\n^ ${text}\n`], ['an item', `- ${text}\n`], ['a quote', `> ${text}\n`],
  ])('reads back in %s', (_place, source) => {
    const written = writeWithDiagnostics(parse(source))
    expect(written.diagnostics).toEqual([])
    expect(render(written.source)).toBe(render(source))
  })
})
