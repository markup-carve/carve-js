import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`

describe('carve#7202 direct GFM import', () => {
  it('retains the hub result across column counts, inline content, and rows', () => {
    const values = ['alpha', 'Beta 42', '*v0*', '`code1`', 'foo *bar* baz', 'n9 `x`']
    for (let columns = 1; columns <= 7; columns++) {
      for (let count = 1; count <= 12; count++) {
        const cells = Array.from({ length: columns }, (_, at) => values[(at + count) % values.length]!)
        const header = row(Array.from({ length: columns }, (_, at) => `Column ${at}`))
        const body = Array.from({ length: count }, (_, at) => row(cells.map((cell, index) =>
          values[(at + index + count) % values.length] ?? cell)))
        const native = `${header}\n${row(Array(columns).fill('---'))}\n${body.join('\n')}\n`
        const pipe = `${header}\n${body.join('\n')}\n`
        for (const input of [native, pipe]) {
          expect(importDocument(input, { from: 'gfm' })).toEqual(importDocument(input, { from: 'gfm', constructs: false }))
        }
      }
    }
  })

  it('leaves other syntax and containers on the hub path', () => {
    for (const input of [
      '> | A | B |\n> | --- | --- |\n> | x | *y* |\n',
      '- | A | B |\n  | --- | --- |\n  | x | *y* |\n',
      '| A | B |\n| --- | --- |\n| x | *y* |\n\nSibling.\n',
      '| A | B |\n| :--- | ---: |\n| x | y |\n',
      '| A | B |\n| --- | --- |\n| [link](https://example.test) | y |\n',
      '| a\n| b\n',
      '|*a*\n|x\n',
      '|= a\n',
      '|=c=|\n',
      '| a=b |\n',
    ]) expect(importDocument(input, { from: 'gfm' })).toEqual(importDocument(input, { from: 'gfm', constructs: false }))
  })
})
