// carve#7513: C2-W-088 and C2-W-146 hold for the text of captions and titles as for that of paragraphs.
import { describe, expect, it } from 'vitest'
import { format } from '../src/format.ts'

const TEXTS: [string, string][] = [
  ['code', '\\`a b\\` c\\`'],
  ['a symbol', '\\:s\\: and u\\:'],
  ['a mention', '\\@joe and a\\@b \\@'],
  ['a raw span', '\\{\\=a=} and \\{='],
  ['a link', '\\[a](u) and \\[c'],
  ['emphasis', '\\*a* b \\*c'],
  ['a comment', '\\{%a%} and \\{%'],
  ['text beside a code span', '\\`a b\\` `c`'],
]

const OWNERS: [string, (text: string) => string][] = [
  ['an image', (text) => `![x](i)\n^ ${text}\n`],
  ['a table', (text) => `| c |\n^ ${text}\n`],
  ['a code block', (text) => `\`\`\`\nx\n\`\`\`\n^ ${text}\n`],
  ['a quote', (text) => `> q\n^ ${text}\n`],
  ['a figure group', (text) => `::: figure\n![x](i)\n:::\n^ ${text}\n`],
  ['a nested image', (text) => `- ![x](i)\n  ^ ${text}\n`],
]

describe.each(OWNERS)('carve#7513: the caption of %s', (_owner, spell) => {
  it.each(TEXTS)('escapes every potential opener of %s', (_kind, text) => {
    expect(format(`${text}\n`)).toBe(`${text}\n`)
    expect(format(spell(text))).toBe(spell(text))
  })
})

describe('carve#7513: the title of a div', () => {
  it.each(TEXTS)('escapes every potential opener of %s', (_kind, text) => {
    const source = `::: warning "${text}"\nx\n:::\n`
    expect(format(source)).toBe(source)
  })

  it('escapes a pair that lint reports', () => {
    expect(format('::: warning "a ~~c~~ b"\nx\n:::\n')).toBe('::: warning "a \\~\\~c~~ b"\nx\n:::\n')
  })
})

describe('carve#7513: blocks with more than one text', () => {
  it('keeps the kinds of a caption out of the block and the block out of the caption', () => {
    const source = '| `c |\n^ \\`a b\\`\n\n> \\`a b\\`\n^ c`\n'
    expect(format(source)).toBe(source)
  })
})
