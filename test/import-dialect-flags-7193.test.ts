import { describe, expect, it } from 'vitest'
import { CarveOptionError } from '../src/index.ts'
import { importDocument } from '../public/formats.ts'

const both = ['markdown', 'gfm'] as const

describe('carve#7193: the 0.1 Markdown dialect flags', () => {
  it('reads the ticket input as 0.1.17 did with the three flags on', () => {
    const input = '::: note\nhi\n:::\n\n[t]{.c} ^[foot]\n'
    for (const from of both) {
      expect(importDocument(input, { from, fencedDivs: true, attributes: true, inlineFootnotes: true }).source)
        .toBe('::: note\nhi\n:::\n\n[t]{.c} ^[foot]\n')
      expect(importDocument(input, { from }).source).toBe('\\::: note\nhi\n\\:::\n\n\\[t]{.c} ^\\[foot]\n')
    }
  })

  it('fencedDivs: reads the opener as Carve does and pairs the closer by length (C2-B-125)', () => {
    const cases: [string, string][] = [
      ['::: warning "Careful"\n- a\n- b\n:::\n', '::: warning "Careful"\n- a\n- b\n:::\n'],
      [':::: x\n::: y\ninner\n:::\n::::\n', ':::: x\n::: y\ninner\n:::\n::::\n'],
      ['::: note\nhi\n::::\n', '::: note\nhi\n:::\n'],
      ['- ::: note\n  hi\n  :::\n', '- ::: note\n  hi\n  :::\n'],
      ['::: note\nunclosed\n', '::: note\nunclosed\n:::\n'],
      ['::: >\nquoted\n:::\n', '> quoted\n'],
    ]
    for (const [input, expected] of cases) expect(importDocument(input, { from: 'gfm', fencedDivs: true }).source).toBe(expected)
  })

  it('attributes: attaches each list Carve accepts to the element it follows or the block below it', () => {
    const cases: [string, string][] = [
      ['a *b*{.c} `d`{#i} [e](u){k=v} b\n', 'a /b/{.c} `d`{#i} [e](u){k=v} b\n'],
      ['{.c}\n- a\n', '{.c}\n- a\n'],
      ['- {.c}\n  para [t]{.d}\n', '- {.c}\n  para [t]{.d}\n'],
      ['a [^1]{#i .c} b\n\n[^1]: n\n', 'a [^1]{#i .c} b\n\n[^1]: n\n'],
      ['a x{.c} b\n', 'a x{.c} b\n'],
      ['a *b*{} c\n', 'a /b/{} c\n'],
    ]
    for (const [input, expected] of cases) expect(importDocument(input, { from: 'gfm', attributes: true }).source).toBe(expected)
  })

  it('attributes: an attribute line above a blank line or under text stays text (U-003, U-031)', () => {
    expect(importDocument('{.c}\n\npara\n', { from: 'gfm', attributes: true }).source).toBe('{.c}\n\npara\n')
    expect(importDocument('x\n{.c}\npara\n', { from: 'gfm', attributes: true }).source).toBe('x\n{.c}\npara\n')
  })

  it('inlineFootnotes: the body is Markdown inline content, and an empty note is a note', () => {
    expect(importDocument('a ^[*em* [l](u)] b ^[] c\n', { from: 'gfm', inlineFootnotes: true }).source)
      .toBe('a ^[/em/ [l](u)] b ^[] c\n')
    expect(importDocument('a \\^[x] `^[y]`\n', { from: 'gfm', inlineFootnotes: true }).source).toBe('a ^\\[x] `^[y]`\n')
  })

  it('abbreviations: on by default, false keeps the definition line as text', () => {
    const input = '*[HTML]: HyperText\n\nHTML here\n'
    expect(importDocument(input, { from: 'gfm' }).source).toBe(input)
    expect(importDocument(input, { from: 'gfm', abbreviations: false }).source).toBe('\\*[HTML]: HyperText\n\nHTML here\n')
  })

  it('abbreviations: Markdown reads definitions only when asked', () => {
    const input = '*[HTML]: HyperText\n\nHTML here\n'
    expect(importDocument(input, { from: 'markdown' }).source).toBe('\\*[HTML]: HyperText\n\nHTML here\n')
    expect(importDocument(input, { from: 'markdown', abbreviations: true }).source).toBe(input)
  })

  it('attributes: an escaped quote does not end a quoted value', () => {
    expect(importDocument('a [x]{title="a\\"b"} c\n', { from: 'gfm', attributes: true }).source).toBe('a [x]{title="a\\"b"} c\n')
  })

  it('attributes: a list has no length limit, and unclosed lists stay linear', () => {
    const title = 'a'.repeat(1200)
    expect(importDocument(`a [x]{title="${title}"} b\n`, { from: 'gfm', attributes: true }).source).toBe(`a [x]{title=${title}} b\n`)
    const started = performance.now()
    importDocument(`${'*a*{.b '.repeat(4000)}\n`, { from: 'gfm', attributes: true })
    expect(performance.now() - started).toBeLessThan(20000)
  })

  it('inlineFootnotes: a note has no length limit, and unclosed brackets stay linear', () => {
    const body = 'word '.repeat(400).trim()
    expect(importDocument(`a ^[${body}] b\n`, { from: 'gfm', inlineFootnotes: true }).source).toBe(`a ^[${body}] b\n`)
    const unclosed = `${'^[a '.repeat(4000)}\n`
    const started = performance.now()
    importDocument(unclosed, { from: 'gfm', inlineFootnotes: true, attributes: true })
    expect(performance.now() - started).toBeLessThan(20000)
  })

  it('the flags combine: attributes inside a fenced div, and on an inline footnote', () => {
    const options = { from: 'gfm', fencedDivs: true, attributes: true, inlineFootnotes: true } as const
    expect(importDocument('::: note\n{.c}\n# h\n:::\n', options).source).toBe('::: note\n{.c}\n= h\n:::\n')
    expect(importDocument('a ^[x]{.c} b\n', options).source).toBe('a ^[x]{.c} b\n')
  })

  it('consecutive lists attach to one element, and a note may start with a caret', () => {
    const options = { from: 'gfm', attributes: true, inlineFootnotes: true } as const
    expect(importDocument('a [x](u){.c}{#id} b\n', options).source).toBe('a [x](u){#id .c} b\n')
    expect(importDocument('a ^[^x] b\n', options).source).toBe('a ^[^x] b\n')
    expect(importDocument('[x](u){href=v} ![a](u){src=v}\n', options).source).toBe('[x](u) ![a](u)\n')
    expect(importDocument('a [t]{.z}{} b *u*{.z}{} c\n', options).source).toBe('a [t]{.z} b /u/{.z}{} c\n')
  })

  it('a bracket inside a code span does not close a note or a span', () => {
    const options = { from: 'gfm', attributes: true, inlineFootnotes: true } as const
    expect(importDocument('a ^[`x]y`] b\n', options).source).toBe('a ^[`x]y`] b\n')
    expect(importDocument('[``x]y``]{.c}\n', options).source).toBe('[`x]y`]{.c}\n')
    expect(importDocument('a ^[`x] b\n', options).source).toBe('a ^[`x] b\n')
    const started = performance.now()
    importDocument(`${'^[\`a '.repeat(4000)}\n`, options)
    expect(performance.now() - started).toBeLessThan(20000)
  })

  it('refuses the flags for another format and a value that is not a boolean', () => {
    expect(() => importDocument('x', { from: 'djot', fencedDivs: true })).toThrow(CarveOptionError)
    expect(() => importDocument('x', { from: 'gfm', attributes: 1 as never })).toThrow(CarveOptionError)
  })
})
