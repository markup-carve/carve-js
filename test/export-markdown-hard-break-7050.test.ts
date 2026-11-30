// Ports of carve-js 0.1.17 test/markdown-wrapper-hard-breaks.test.ts, test/markdown-terminal-hard-break.test.ts and
// the definition-term row of test/padded-emphasis-behind-an-escape-and-at-the-wrapper-lines.test.ts (carve#7050).
// The stored-tree fixture leaves out the directive-title, heading-slug and soft-break rows, which are other causes.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { migrateTree } from '../src/index.ts'
import trees from './fixtures/markdown-terminal-hard-break-7050.json'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('Markdown wrappers ending in a hard break (carve#7050)', () => {
  it.each([
    [':: word \\\n: definition\n', '**word <br>**\n\ndefinition\n'],
    [':: word\\\n: definition\n', '**word<br>**\n\ndefinition\n'],
    [':: word\t\\\n: definition\n', '**word\t<br>**\n\ndefinition\n'],
    [':: word  \\\n: definition\n', '**word  <br>**\n\ndefinition\n'],
    ['{*a \\\n*}\n', '**a <br>**\n'],
    ['{/a \\\n/}\n', '*a <br>*\n'],
    ['{~a \\\n~}\n', '~~a <br>~~\n'],
    ['x {*a\\\n*} y\n', 'x **a<br>** y\n'],
    ['x {/a\\\n/} y\n', 'x *a<br>* y\n'],
    ['x {~a\\\n~} y\n', 'x ~~a<br>~~ y\n'],
    ['::: figure\n![a](x.png)\n^ p\\\n:::\n^ g\\\n', '![a](x.png)\n\n*p<br>*\n\n**g<br>**\n'],
    ['::: figure\n![a](x.png)\n^ p \\\n:::\n^ g \\\n', '![a](x.png)\n\n*p <br>*\n\n**g <br>**\n'],
    ['{*\na\\\n*}\n', '**a<br>**\n'],
    ['{/\na\\\n/}\n', '*a<br>*\n'],
    ['{~\na\\\n~}\n', '~~a<br>~~\n'],
    // 0.1 wrote `<strong>*a*<br></strong>`; carve#7048 spells the emphasis nested in a strong as HTML.
    ['{*\n{/a/}\\\n*}\n', '**<em>a</em><br>**\n'],
    [':: \\ t\\ \n: d', ' **t<br>**\n\nd\n'],
  ])('keeps the break at the end of %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })

  it('keeps an escaped literal backslash separate from a hard break', () => {
    expect(markdown(':: word\\\\\n: definition\n')).toBe('**word\\\\**\n\ndefinition\n')
  })
})

describe('terminal hard breaks (carve#7050)', () => {
  it.each(trees)('keeps hard breaks for $template with $name', ({ document, markdown: expected }) => {
    expect(toMarkdown(migrateTree(document).document).output).toBe(expected)
  })

  it.each([
    ['a\\\n', 'a<br>\n'],
    ['\\\n', '<br><!---->\n'],
    ['a\\\nb\n', 'a\\\nb\n'],
    ['a\\\n\\\n', 'a\\\n<br>\n'],
  ])('keeps parser-produced hard breaks for %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
