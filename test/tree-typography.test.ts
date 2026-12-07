import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { SMART_QUOTE_LOCALES } from '../extensions/inline/smart-quotes.ts'
import type { Inline } from '../src/ast-nodes.ts'
import { parse, render, smartTypographyTree, treesEqual, write, type Block, type DocumentNode, type Node } from '../public/index.ts'

function tree(value: string): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value }] },
  ] }
}

function variantTree(value: string, index: number): DocumentNode {
  let block: Block = index % 6 === 0
    ? { type: 'heading', level: index % 3 + 1, children: [{ type: 'text', value }] }
    : { type: 'paragraph', children: [{ type: 'text', value }] }
  for (let depth = 0; depth < index % 4; depth++) block = { type: 'block_quote', children: [block] }
  return { type: 'document', astVersion: '3.0', children: [block,
    ...(index % 5 === 0 ? [{ type: 'code_block' as const, value: '"code"...\n' }] : []),
  ] }
}

function transformedText(document: DocumentNode): string {
  const paragraph = document.children[0]
  if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('missing text')
  return paragraph.children[0].value
}

describe('smartTypographyTree', () => {
  const staged = JSON.parse(readFileSync(new URL('../data/conformance/tree-typography.json', import.meta.url), 'utf8')) as {
    cases: { name: string, locale: string, input: DocumentNode, expected: DocumentNode, inputAfter?: DocumentNode }[]
  }
  it.each(staged.cases)('passes staged case: $name', ({ locale, input, expected, inputAfter }) => {
    const original = structuredClone(input)
    expect(smartTypographyTree(input, { locale })).toEqual(expected)
    expect(input).toEqual(inputAfter ?? original)
  })

  it('uses the German locale and leaves the caller tree untouched', () => {
    const input = tree('"Hallo" -- sagte er...')
    const before = structuredClone(input)
    const output = smartTypographyTree(input, { locale: 'de' })
    expect(transformedText(output)).toBe('„Hallo“ – sagte er…')
    expect(input).toEqual(before)
    expect(output).not.toBe(input)
    expect(smartTypographyTree(output, { locale: 'de' })).toEqual(output)
    expect(write(output)).toBe('„Hallo“ – sagte er…\n')
    expect(render(output, { smartTypography: false })).toBe('<p>„Hallo“ – sagte er…</p>')
  })

  it('keeps URL tokens in prose literal', () => {
    expect(transformedText(smartTypographyTree(tree('See https://x.test/a--b?q=... and "done"'))))
      .toBe('See https://x.test/a--b?q=... and “done”')
    expect(transformedText(smartTypographyTree(tree('See "https://x.test/a--b"...'))))
      .toBe('See “https://x.test/a--b”…')
    expect(transformedText(smartTypographyTree(tree("See https://x.test/o'clock and www.x.test/o'clock"))))
      .toBe("See https://x.test/o'clock and www.x.test/o'clock")
    expect(transformedText(smartTypographyTree(tree('See xhttps://x.test/a--b'))))
      .toBe('See xhttps://x.test/a–b')
  })

  it('protects URLs split across adjacent text nodes', () => {
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [
        { type: 'text', value: 'See ht' },
        { type: 'text', value: 'tps://x.test/a' },
        { type: 'text', value: '--b?q=...' },
        { type: 'text', value: ' and "done"' },
      ] },
    ] }
    const result = smartTypographyTree(input)
    expect(result.children[0]).toMatchObject({ children: [
      { type: 'text', value: 'See ht' },
      { type: 'text', value: 'tps://x.test/a' },
      { type: 'text', value: '--b?q=...' },
      { type: 'text', value: ' and “done”' },
    ] })
    const trailing = tree('See https://x.test/a--b...')
    expect(transformedText(smartTypographyTree(trailing))).toBe('See https://x.test/a--b…')
    const splitTrailing: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [
        { type: 'text', value: 'See https://x.test/a--b' },
        { type: 'text', value: '...' },
      ] },
    ] }
    expect(smartTypographyTree(splitTrailing).children[0]).toMatchObject({ children: [
      { type: 'text', value: 'See https://x.test/a--b' },
      { type: 'text', value: '…' },
    ] })
    for (const [parts, expected] of [
      [['https://x.test/a', '..', '.'], 'https://x.test/a…'],
      [['https://x.test/a', '....'], 'https://x.test/a.…'],
      [["See https://x.test/o", "'clock and ", '"done"'], "See https://x.test/o'clock and “done”"],
    ] as const) {
      const segmented: DocumentNode = { type: 'document', astVersion: '3.0', children: [
        { type: 'paragraph', children: parts.map((value) => ({ type: 'text', value })) },
      ] }
      const copy = structuredClone(segmented)
      const output = smartTypographyTree(segmented)
      expect(segmented).toEqual(copy)
      expect((output.children[0] as Extract<Node, { type: 'paragraph' }>).children.map((node) =>
        node.type === 'text' ? node.value : '').join('')).toBe(expected)
      expect(smartTypographyTree(output)).toEqual(output)
    }
  })

  it('uses the language fallback and leaves unit spacing alone', () => {
    expect(transformedText(smartTypographyTree(tree('"Hallo"... 45 kW'), { locale: 'DE_at' })))
      .toBe('„Hallo“… 45 kW')
    expect(transformedText(smartTypographyTree(tree('"Hello"'), { locale: 'xx' })))
      .toBe('“Hello”')
  })

  it('keeps URL typography stable across text-node split positions', () => {
    for (const value of ["See https://x.test/o'clock...", 'See https://x.test/a....', 'See "https://x.test/a"...']) {
      const expected = transformedText(smartTypographyTree(tree(value)))
      for (let split = 1; split < value.length; split++) {
        const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
          { type: 'paragraph', children: [
            { type: 'text', value: value.slice(0, split) }, { type: 'text', value: value.slice(split) },
          ] },
        ] }
        const result = smartTypographyTree(input)
        const paragraph = result.children[0]
        if (paragraph?.type !== 'paragraph') throw new Error('missing paragraph')
        expect(paragraph.children.map((node) => node.type === 'text' ? node.value : '').join('')).toBe(expected)
      }
    }
  })

  it('uses a nonbreaking-space node as a quote boundary', () => {
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [
        { type: 'text', value: 'Hello' }, { type: 'non_breaking_space' }, { type: 'text', value: '"world"' },
      ] },
    ] }
    expect(smartTypographyTree(input).children[0]).toMatchObject({ children: [
      { type: 'text', value: 'Hello' }, { type: 'non_breaking_space' }, { type: 'text', value: '“world”' },
    ] })
  })

  it('uses the quote glyphs in the pinned locale catalog', () => {
    const catalog = JSON.parse(readFileSync(new URL('../data/typography-locales.json', import.meta.url), 'utf8')) as {
      locales: { locale: string, openDouble: string, closeDouble: string, openSingle: string, closeSingle: string }[]
    }
    const pinned = Object.fromEntries(catalog.locales.map((row) => [row.locale, [
      row.openDouble, row.closeDouble, row.openSingle, row.closeSingle,
    ]]))
    expect(pinned).toEqual(SMART_QUOTE_LOCALES)
  })

  it('reads the inline boundary behind a quote and adjacent text', () => {
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [
        { type: 'code', value: 'x' },
        { type: 'text', value: '"done' },
        { type: 'text', value: "'9" },
      ] },
    ] }
    const result = smartTypographyTree(input)
    expect(result.children[0]).toMatchObject({ children: [
      { type: 'code', value: 'x' },
      { type: 'text', value: '”done' },
      { type: 'text', value: '’9' },
    ] })
  })

  it('uses an existing smart quote opener as the next quote boundary', () => {
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [
        { type: 'smart_punctuation', kind: 'left_double_quote', source: '"', glyph: '“' },
        { type: 'text', value: '"abc' },
      ] },
    ] }
    const result = smartTypographyTree(input, { locale: 'de' })
    expect(result.children[0]).toMatchObject({ children: [
      { type: 'smart_punctuation', kind: 'left_double_quote', source: '"', glyph: '“' },
      { type: 'text', value: '„abc' },
    ] })
  })

  it('keeps quote context across a run of transparent comments', () => {
    const comments = Array.from({ length: 1000 }, () => ({ type: 'comment' as const, form: 'braced' as const, value: '' }))
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [{ type: 'text', value: 'a' }, ...comments, { type: 'text', value: '"b' }] },
    ] }
    const output = smartTypographyTree(input)
    const paragraph = output.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('missing paragraph')
    expect(paragraph.children.at(-1)).toEqual({ type: 'text', value: '”b' })
  })

  it('treats only braced comments as transparent to quotes', () => {
    for (const [form, value] of [['braced', '“word'], ['line', '”word'], ['block', '”word']] as const) {
      const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
        { type: 'paragraph', children: [
          { type: 'text', value: ' ' }, { type: 'comment', form, value: 'c' }, { type: 'text', value: '"word' },
        ] },
      ] }
      expect(smartTypographyTree(input).children[0]).toMatchObject({ children: [
        { type: 'text', value: ' ' }, { type: 'comment', form, value: 'c' }, { type: 'text', value },
      ] })
    }
  })

  it('distinguishes a literal German quote from a converted opening quote', () => {
    expect(transformedText(smartTypographyTree(tree('„"abc'), { locale: 'de' }))).toBe('„“abc')
    expect(transformedText(smartTypographyTree(tree('""abc'), { locale: 'de' }))).toBe('„„abc')
  })

  it('transforms prose slots in text-node metadata', () => {
    const input = tree('"body"')
    const paragraph = input.children[0]
    if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('missing text')
    paragraph.children[0].metadata = { title: [{ type: 'text', value: '"Title"...' }] }
    const output = smartTypographyTree(input)
    const result = output.children[0]
    if (result?.type !== 'paragraph' || result.children[0]?.type !== 'text') throw new Error('missing text')
    expect(result.children[0].value).toBe('“body”')
    expect(result.children[0].metadata?.title).toEqual([{ type: 'text', value: '“Title”…' }])
  })

  it.each([
    ['title', { title: [{ type: 'text' as const, value: '"t"...' }] }],
    ['subtitle', { subtitle: [{ type: 'text' as const, value: 'a--b' }, { type: 'text' as const, value: ' "c"' }] }],
    ['bibliography title', { bibliography: { title: [{ type: 'text' as const, value: "it's 'q'" }] } }],
    ['bibliography container title', { bibliography: { containerTitle: [{ type: 'text' as const, value: '"x' }, { type: 'text' as const, value: 'y"' }] } }],
  ])('transforms the %s slot of every text node in a multi-node run (carve-js#6374)', (_name, metadata) => {
    const alone = smartTypographyTree({ type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [{ type: 'text', value: 'a', metadata }] },
    ] })
    const expected = (alone.children[0] as { children: Node[] }).children[0]!.metadata
    for (const length of [2, 3]) {
      for (let position = 0; position < length; position++) {
        const children: Inline[] = Array.from({ length }, (_, at) => ({ type: 'text' as const, value: '"b',
          ...(at === position ? { metadata } : {}) }))
        const output = smartTypographyTree({ type: 'document', astVersion: '3.0', children: [
          { type: 'heading', level: 2, children },
        ] })
        expect((output.children[0] as { children: Node[] }).children[position]!.metadata).toEqual(expected)
      }
    }
  })

  it('accepts a required extension through its registration', () => {
    const input = tree('"Hello"...')
    input.extensions = [{ name: 'example.foo', version: '1', required: true, slots: [] }]
    const definition = { name: 'example.foo', version: '1', props: {}, slots: {} }
    expect(() => smartTypographyTree(input)).toThrow()
    expect(transformedText(smartTypographyTree(input, { extensions: [definition] }))).toBe('“Hello”…')
  })

  it('leaves protected nodes and attributes as supplied', () => {
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', attrs: { id: 'plain--id' }, children: [
        { type: 'text', value: '"yes"...' },
        { type: 'code', value: '"code"...' },
        { type: 'math', display: false, value: '"math"...' },
        { type: 'raw_inline', format: 'html', value: '"raw"...' },
        { type: 'autolink', href: 'https://x.test/a--b' },
        { type: 'link', href: 'https://x.test/a--b', children: [{ type: 'text', value: '"label"...' }] },
      ] },
    ] }
    const result = smartTypographyTree(input)
    const paragraph = result.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('missing paragraph')
    expect(paragraph.attrs).toEqual({ id: 'plain--id' })
    expect(paragraph.children[0]).toMatchObject({ type: 'text', value: '“yes”…' })
    expect(paragraph.children[1]).toMatchObject({ type: 'code', value: '"code"...' })
    expect(paragraph.children[2]).toMatchObject({ type: 'math', display: false, value: '"math"...' })
    expect(paragraph.children[3]).toMatchObject({ type: 'raw_inline', format: 'html', value: '"raw"...' })
    expect(paragraph.children[4]).toMatchObject({ type: 'autolink', href: 'https://x.test/a--b' })
    expect(paragraph.children[5]).toMatchObject({ type: 'link', href: 'https://x.test/a--b', children: [
      { type: 'text', value: '“label”…' },
    ] })
  })

  it('walks nested prose slots', () => {
    const input: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'heading', level: 2, children: [{ type: 'text', value: '"Title"...' }] },
      { type: 'block_quote', children: [{ type: 'paragraph', children: [{ type: 'text', value: '"Nested" -- yes' }] }] },
    ] }
    const output = smartTypographyTree(input, { locale: 'de' })
    expect(output.children[0]).toMatchObject({ children: [{ type: 'text', value: '„Title“…' }] })
    expect(output.children[1]).toMatchObject({ children: [{ children: [{ type: 'text', value: '„Nested“ – yes' }] }] })
  })

  it('keeps 1,000 generated text variants stable through the writer', () => {
    const words = ['Hallo', 'friend', '45 kW', 'a', 'word']
    const dashes = ['--', '---', '----', '-----']
    for (let index = 0; index < 1000; index++) {
      const value = `${'a'.repeat(index % 3)}"${words[index % words.length]}" ${dashes[index % dashes.length]} ${words[(index * 7) % words.length]}...`
      const input = variantTree(value, index)
      const before = structuredClone(input)
      const output = smartTypographyTree(input, { locale: index % 2 ? 'en' : 'de' })
      expect(input).toEqual(before)
      expect(smartTypographyTree(output, { locale: index % 2 ? 'en' : 'de' })).toEqual(output)
      expect(treesEqual(parse(write(output), { positions: false }), output)).toBe(true)
    }
  })
})
