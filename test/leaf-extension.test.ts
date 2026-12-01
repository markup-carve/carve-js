import { describe, expect, it } from 'vitest'
import { decodeTree, parse, parseTree, render, treesEqual, writeWithDiagnostics,
  type ExtensionDefinition } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'

const leaf: ExtensionDefinition = {
  name: 'test.leaf', version: '1', matcher: { form: 'leaf', name: 'a' }, props: {}, slots: {},
  transform: (claim) => claim.form === 'leaf' ? {
    type: 'block_extension', name: 'test.leaf', version: '1', children: [],
    fallback: [{ type: 'leaf_extension', name: claim.name, children: claim.children }],
  } : null,
}

describe('C2-B-238 and C2-B-239 leaf extension lines', () => {
  it('parses a one-line label and merges attributes in source order', () => {
    const source = '{#v .first}\n::a[x *y*]{.last k=v}\n'
    const node = parse(source, { positions: false }).children[0]
    expect(node).toMatchObject({ type: 'leaf_extension', name: 'a',
      attrs: { id: 'v', classes: ['first', 'last'], keyValues: [['k', 'v']] },
      children: [{ type: 'text', value: 'x ' }, { type: 'strong', children: [{ type: 'text', value: 'y' }] }] })
    expect(render(source)).toBe('<div id="v" class="ext-a first last" k="v">x <strong>y</strong></div>')
    expect(treesEqual(parseTree(source, { positions: false }).document,
      decodeTree(JSON.stringify(parseTree(source, { positions: false }).document)))).toBe(true)
  })

  it('keeps lazy lines in their paragraph and writes a paragraph opener safely', () => {
    expect(parse('p\n::a[x]\n', { positions: false }).children[0]?.type).toBe('paragraph')
    const text = { type: 'document' as const, astVersion: '2.0',
      children: [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: '::a[x]' }] }] }
    const output = writeWithDiagnostics(text)
    expect(output.diagnostics).toEqual([])
    expect(parse(output.source, { positions: false }).children).toEqual(text.children)
    expect(parse('\\::a[x]\n', { positions: false }).children[0]?.type).toBe('paragraph')
  })

  it.each([
    '- ::a[x]\n', '> ::a[x]\n', '::: box\n::a[x]\n:::\n', '[^n]: ::a[x]\n', ':: t\n: ::a[x]\n',
  ])('opens inside a block container: %s', (source) => {
    expect(JSON.stringify(parse(source, { positions: false }).children)).toContain('"type":"leaf_extension"')
  })

  it('keeps a line-block line as text', () => {
    const node = parse('::: |\n::a[x]\n:::\n', { positions: false }).children[0]
    expect(node).toMatchObject({ type: 'line_block', children: [
      { type: 'line', children: [{ type: 'text', value: '::a[x]' }] },
    ] })
  })

  it('accepts nested and escaped label brackets, and reports a line break in a supplied label', () => {
    expect(parse('::a[x [y] \\] z]\n', { positions: false }).children[0]?.type).toBe('leaf_extension')
    expect(parse('::a[x] tail\n', { positions: false }).children[0]?.type).toBe('paragraph')
    const document = { type: 'document' as const, astVersion: '2.0', children: [
      { type: 'leaf_extension' as const, name: 'a', children: [{ type: 'text' as const, value: 'x\ny' }] },
    ] }
    expect(writeWithDiagnostics(document).diagnostics.map((entry) => entry.code)).toContain('field-unspellable')
    document.children[0]!.children[0]!.value = '[x]y]'
    const bracketed = writeWithDiagnostics(document)
    expect(bracketed.source).toBe('::a[[x]y\\]]\n')
    expect(bracketed.diagnostics).toEqual([])
  })

  it('C2-B-238: pairs label brackets across text nodes and escapes only what would break the line', () => {
    const leafOf = (children: unknown[]) => ({ type: 'document' as const, astVersion: '2.0',
      children: [{ type: 'leaf_extension' as const, name: 'a', children }] }) as never
    const text = (value: string) => ({ type: 'text', value })
    const written = (children: unknown[]) => writeWithDiagnostics(leafOf(children))
    expect(written([text('x[y')]).source).toBe('::a[x\\[y]\n')
    expect(written([text('x['), { type: 'strong', children: [text('y')] }, text(']')]).source).toBe('::a[x[*y*]]\n')
    expect(written([text('[x](y)')]).source).toBe('::a[\\[x\\](y)]\n')
    for (const children of [[text('x[y')], [text('[x](y)')]]) {
      expect(parse(written(children).source, { positions: false }).children)
        .toEqual([{ type: 'leaf_extension', name: 'a', children }])
    }
  })

  it('claims a leaf and retains its source form for a reader without the matcher', () => {
    const document = parseTree('::a[x *y*]{.wide}\n', { positions: false, extensions: [leaf] }).document
    expect(document.children[0]).toMatchObject({ type: 'block_extension', name: 'test.leaf',
      source: { form: 'leaf', name: 'a', body: 'x *y*' }, attrs: { classes: ['wide'] } })
    const output = writeWithDiagnostics(document)
    expect(output.source).toBe('::a[x *y*]{.wide}\n')
    expect(output.diagnostics).toEqual([])
    expect(writeWithDiagnostics(document, { extensions: [leaf] }).diagnostics).toEqual([])
  })

  it('C2-B-238: a claimed leaf whose label reads like a block opener writes back without a loss', () => {
    for (const source of ['::a[# hi]\n', '::a[- item]\n']) {
      const document = parseTree(source, { positions: false, extensions: [leaf] }).document
      const output = writeWithDiagnostics(document)
      expect(output.source).toBe(source)
      expect(output.diagnostics).toEqual([])
    }
  })

  it('imports a div with an ext class and inline content as a leaf', () => {
    const result = importDocument('<div class="ext-a wide">x <strong>y</strong></div>', { from: 'html' })
    expect(result.document.children[0]).toMatchObject({ type: 'leaf_extension', name: 'a', attrs: { classes: ['wide'] } })
    expect(render(result.source)).toBe('<div class="ext-a wide">x <strong>y</strong></div>')
    expect(importDocument('<div class="ext-a"><p>x</p></div>', { from: 'html' }).document.children[0]?.type).toBe('div')
  })
})
