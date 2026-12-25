// carve#8727 (C2-W-088, C2-W-092): each line of a missing node that would end it takes a backslash, also behind another one.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

const FENCE = '```'

describe('two lines of a node that each need a backslash', () => {
  it.each([
    ['a colon fence behind a code fence', `<h2><span class=k>a\n${FENCE}\n::: d</span></h2>`,
      `== [a\n   \\${FENCE}\n   \\::: d]{.k}\n`],
    ['list markers in an item', '<ul><li><h3><span class=k>a\n1. r\n1. r</span></h3></li></ul>',
      '- === [a\n      1\\. r\n      1\\. r]{.k}\n'],
    ['table rows around a line that opens nothing there', '<h2><span class=k>a\n# h\n| x |\n1. r\n| x |</span></h2>',
      '== [a\n   # h\n   \\| x |\n   1. r\n   \\| x |]{.k}\n',
      // The exact source: `writtenAs` takes the line `1. r` for a list item that needs no repair.
      '== [a\n   \\# h\n   \\| x \\|\n   1\\. r\n   \\| x \\|]{.k}\n'],
    ['a term', `<dl><dt><span class=k>a\n${FENCE}\n::: d</span></dt><dd>d</dd></dl>`,
      `:: [a\n   \\${FENCE}\n   \\::: d]{.k}\n: d\n`],
    ['a line comment in a nested node', `<h2><span class=k>x <b>a\n${FENCE}\n%% c</b></span></h2>`,
      `== [x *a\n   \\${FENCE}\n   \\%% c*]{.k}\n`],
  ])('writes both for %s', (_name, html, source, imported?: string) => {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toEqual(writtenAs(imported ?? source))
    expect(format(result.source)).toBe(result.source)
    expect(result.diagnostics.filter(({ code }) => code.endsWith('-unspellable'))).toEqual([])
    expect(format(source)).toBe(source)
  })

  it.each([
    ['<h2><span class=k>a\n| x |</span> |</h2>', '== [a\n   \\| x |]{.k} |\n'],
    ['<h2><b><span class=k>a\n| x |</span></b> |</h2>', '== *[a\n   \\| x |]{.k}* |\n', '== {*[a\n   \\| x |]{.k}*} |\n'],
    ['<h2><span class=k>a\n```\n| x |</span> |</h2>', '== [a\n   \\```\n   \\| x |]{.k} |\n'],
    ['<h2><span class=k>a\n| x |\n***<br>b</span></h2>', '== [a\n   \\| x |\n   ***\\\n   b]{.k}\n'],
  ])('reads the whole line in %j', (html, source, imported?: string) => {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toEqual(writtenAs(imported ?? source))
    expect(format(result.source)).toBe(result.source)
    expect(format(source)).toBe(source)
    expect(result.diagnostics.filter(({ code }) => code.endsWith('-unspellable'))).toEqual([])
  })

  it.each([
    ['the closer behind it', '== [a\n   \\| x |\n   ***]{.k}\n'],
    ['the closers of two nodes behind it', '== [x /a\n   \\| x |\n   ***/]{.k}\n'],
    ['the fence around it', '- ::: note\n  == [a\n     1. r\n     \\| x |\n     b]{.k}\n  :::\n'],
  ])('leaves a line bare that opens no block because of %s', (_name, source) => {
    expect(format(source)).toBe(source)
  })
})
