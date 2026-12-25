import { describe, expect, it } from 'vitest'
import { childNodes, type DocumentNode, type Inline, type TextNode } from '../src/ast.ts'
import { format, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { BracketRun } from '../src/write-bracket-run.ts'
import { scanTextNoteClosers } from '../src/write-check-openers.ts'
import { createWriter } from '../src/write-state.ts'
import { WORK_FLOOR, writeShieldedGroup } from '../src/write-repair-state.ts'
import { growthRatio } from './support/growth.ts'
import { writtenAs } from './support/written-as.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

function expectRoundTrip(tree: DocumentNode): string {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics, source).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree), source).toBe(true)
  expect(format(source)).toBe(source)
  return source
}

describe('brackets of a quoted attribute that a later escape breaks up (carve#8405)', () => {
  it.each([
    '[{a="["}\\[a\\]\\[b\\]{a="]"}]{}',
    '^\\[{k="^["}[^]()[\\^]()',
    '^[[{k="]"}\\][^]()[^][]',
    '^[{a="^["}*[\\^]()*\\][\\^]()',
    '^[*\\]\'[*{{a="]"}[\\^][]',
    '^[*[^^{a=[}{b=]}/*[\\^](u)*^[[][\\^][]',
    '^[*[\\][^][]\\[*^[]]{}',
    '^[*[^][x][\\^](u)* [\\^][]',
    '^[*\\]^\\[[^][][^][]*',
    '^[\\][][^[^][]]{}',
    '\\[^[[][^][][]',
    '^[[^]()^[[\\^][k][^][]',
    '^[*\\]^[*[^][]*{a="]"}',
    '^[{a="["}[[\\^]{}[][^]{}[^][]',
    '^[*^[^]{}*}* [\\^][k]',
    '^[*^[^](u)*}[\\^][k][\\^][]',
    '^\\[{x="]"}[\\^]{}[x]][\\^]()',
    '[{x="^["}[\\^][k]',
  ])('keeps the parsed tree of %s', source => {
    expectRoundTrip(parse(source, { positions: false }))
  })

  it.each([
    '[][^](){a="\\["}',
    '{a="\\["}[^][]',
    '{a="\\["}[^][x]',
    '{a="\\]"}^[][^][x',
    '{[^][[^]()\\[]{a="["}',
    '[^][{{k="]]',
    '"{a="]"}',
  ])('keeps the text %s in every bracketed node', value => {
    const children = [text(value)]
    expectRoundTrip(paragraph({ type: 'span', children }))
    expectRoundTrip(paragraph({ type: 'link', href: 'u', children }))
    expectRoundTrip(paragraph({ type: 'inline_footnote', children }))
  })

  it('escapes text beside a complete attribute as before', () => {
    expect(expectRoundTrip(paragraph({ type: 'span', children: [text('"{a="]"}')] }))).toBe('[\\"{a=\\"\\]\\"}]{}\n')
  })

  it('asks once for a closer before several nested caret labels', () => {
    expectRoundTrip(parse('^[' + '\\]'.repeat(400) + '*' + '[\\^](u)'.repeat(400) + '*', { positions: false }))
  })

  it('keeps a quoted value in a ruby base of a link', () => {
    const pair = { type: 'ruby_pair' as const, base: [text('{k="^["}')], annotation: [text('[]()')] }
    const { source, diagnostics } = writeWithDiagnostics(paragraph({ type: 'link', href: 'u', children: [{ type: 'ruby', pairs: [pair] }] }))
    expect(source).toBe('[{k="^["}(\\[\\]())](u)\n')
    expect(diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/0/children/0'])
  })

  it('gives a group the same retries behind many other blocks', () => {
    const source = '^[\\]*[^][]*\n'
    expectRoundTrip(parse(`${`${'x'.repeat(1500)}\n\n`.repeat(60)}${source}`, { positions: false }))
  })

  it.each([1000, 5000, 80_000])('finds the same spelling behind %i characters of the same paragraph', length => {
    const source = '^\\[{k="^["}[^]()[\\^]()'
    const written = expectRoundTrip(parse(`${'x'.repeat(length)} ${source}`, { positions: false }))
    expect(written.slice(length + 1)).toEqual(writtenAs('^[{k="^["}\\[^\\]()[\\^]()\n'))
  })

  it('reports only the empty node of a group with one (carve#8556)', () => {
    const tree = paragraph({ type: 'emphasis', children: [] }, { type: 'link', href: 'u', children: [text('[]()[^]')] })
    expect(writeWithDiagnostics(tree).diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/0'])
  })

  it('writes a lossy paragraph the same behind another lossy one', () => {
    const lossy = (): DocumentNode['children'] =>
      paragraph({ type: 'emphasis', children: [] }, { type: 'link', href: 'u', children: [text('[^x][^]')] }).children
    const behind = (first: Inline): string => {
      const tree = paragraph(first)
      tree.children.push(...lossy())
      return writeWithDiagnostics(tree).source
    }
    expect(behind({ type: 'small_caps', children: [text('p')] })).toBe(behind(text('p')))
  })

  it('charges the readbacks of the repair rounds', () => {
    const w = createWriter(null, false)
    const tree = paragraph({ type: 'small_caps', children: [text('^[*x* _x_')] })
    const stats = { planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [] }
    writeShieldedGroup(w, { path: 'plan', check: true, stats }, tree, 0, true)
    expect(w.work.spent).toBe(w.work.chars)
  })

  it('charges every parse of a group it writes again', () => {
    const w = createWriter(null, false)
    const tree = paragraph({ type: 'small_caps', children: [text('[' + 'x'.repeat(9000))] })
    const stats = { planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [] }
    writeShieldedGroup(w, { path: 'plan', check: true, stats }, tree, 0, true)
    expect(w.work.chars).toBeGreaterThan(0)
    expect(w.work.spent).toBe(w.work.chars)
    expect(w.work.spent).toBeLessThan(WORK_FLOOR)
  })
})

describe('text slots that cannot be coalesced in place (C2-A-161)', () => {
  const values = ['^', '[z', 'x']
  const expected = writeWithDiagnostics(paragraph(...values.map(text)))

  it.each([
    ['a fixed element', { configurable: false }],
    ['a read-only element', { writable: false }],
  ])('leaves %s alone', (_, descriptor) => {
    for (let at = 0; at < values.length; at++) {
      const children = values.map(text)
      const original = [...children]
      Object.defineProperty(children, at, descriptor)
      const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
      expect(writeWithDiagnostics(tree)).toEqual(expected)
      expect(children).toHaveLength(original.length)
      children.forEach((child, index) => { expect(child).toBe(original[index]) })
    }
  })

  it('reports a lost control character at its own leaf', () => {
    const { diagnostics } = writeWithDiagnostics(paragraph(text('^['), text('z\u0000')))
    expect(diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/1/value'])
  })

  it('keeps the identity of shared text beside a frozen slot', () => {
    const shared = text('-')
    const children = () => [text('-'), shared, text('-'), shared]
    const slot: Inline[] = children()
    Object.freeze(slot)
    const frozen: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: slot }] }
    expect(writeWithDiagnostics(frozen)).toEqual(writeWithDiagnostics(paragraph(...children())))
  })

  it('reads an element defined by a getter', () => {
    const children = values.map(text)
    const middle = text('[z')
    Object.defineProperty(children, 1, { get: () => middle, enumerable: true, configurable: true })
    const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
    expect(writeWithDiagnostics(tree)).toEqual(expected)
    expect(children[1]).toBe(middle)
  })
})

/** The text at `path` of the first cell of `source`, split at `at`, with the wraps moved along. */
function splitCell(source: string, at: number): Parameters<typeof writeWithDiagnostics> {
  const { tree, layout } = parseWithLayout(source, { positions: false })
  const wraps = layout.nodes.flatMap(entry => entry.wraps ?? [])
  const slot = wraps[0]!.path.split('/').slice(1, -1)
  const children = slot.reduce<never>((node, key) => node[key], tree as never) as TextNode[]
  const { value } = children[0]!
  children.splice(0, 1, text(value.slice(0, at)), text(value.slice(at)))
  for (const wrap of wraps) {
    if (wrap.offset < at) continue
    wrap.offset -= at
    wrap.path = `/${slot.join('/')}/1`
  }
  return [tree, { layout }]
}

describe('texts of a cell that join around a note opener (C2-L-021, C2-A-161)', () => {
  it.each([
    ['| a |\n+ b^[x |\n', 6],
    ['| a |\n+ b^[x |\n+ y |\n', 8],
    ['| a^[x |\n+ b |\n', 6],
  ])('keeps the continuation rows of %j', (source, length) => {
    for (let at = 1; at < length; at++) {
      expect(writeWithDiagnostics(...splitCell(source, at)), `split at ${at}`).toMatchObject({ source, diagnostics: [] })
    }
  })
})

describe('the bracket scans of a long text', () => {
  const expectLinear = (scan: (node: TextNode) => void, value: (size: number) => string): void => {
    const [small, large] = [text(value(2_000)), text(value(32_000))]
    const { ratio, times } = growthRatio(() => { scan(small) }, () => { scan(large) })
    expect(ratio, `${times.map(time => time.toFixed(1)).join(', ')} ms`).toBeLessThan(80)
  }

  it('reads an unfinished quoted value in linear time', () => {
    const owner = paragraph().children[0]!
    expectLinear((node) => {
      const run = new BracketRun(() => true, [], owner, true)
      run.add(node)
      run.finish()
    }, size => `{k="${'\\]'.repeat(size)}[^]`)
  })

  it('reads many wrappers that each open a note in linear time', () => {
    const wrappers = (size: number): DocumentNode => paragraph(text('^[]'),
      ...Array.from({ length: size }, (): Inline => ({ type: 'strong', children: [text('^[]')] })),
      { type: 'link', href: 'u', children: [text('^')] })
    const [small, large] = [wrappers(1000).children, wrappers(16_000).children].map(children => childNodes(children[0]!))
    const { ratio, times } = growthRatio(() => { scanTextNoteClosers(undefined, small!, [], true) },
      () => { scanTextNoteClosers(undefined, large!, [], true) })
    expect(ratio, `${times.map(time => time.toFixed(1)).join(', ')} ms`).toBeLessThan(80)
  })

  it('writes the continuation rows of one text in linear time', () => {
    const { tree, layout } = parseWithLayout(`| a^[x |\n${'+ a\\! |\n'.repeat(4000)}`, { positions: false })
    const short = parseWithLayout(`| a^[x |\n${'+ a\\! |\n'.repeat(250)}`, { positions: false })
    const { ratio, times } = growthRatio(() => writeWithDiagnostics(short.tree, { layout: short.layout }),
      () => writeWithDiagnostics(tree, { layout }))
    expect(ratio, `${times.map(time => time.toFixed(1)).join(', ')} ms`).toBeLessThan(48)
  })

  it('reads a note with a masked bracket at its end in linear time', () => {
    const link: Inline = { type: 'link', href: 'u', children: [text('^')] }
    expectLinear((node) => { scanTextNoteClosers(undefined, [node, link], [], true) }, size => `^[${'x'.repeat(size)}[^[] `)
  })
})

describe('lint escapes of a group that lost its wrappers (carve#8381)', () => {
  it('stay the same where the text is split behind an opening mark', () => {
    const strong = (...values: string[]): DocumentNode =>
      paragraph({ type: 'strong', children: [{ type: 'small_caps', children: values.map(text) }] })
    const { source } = writeWithDiagnostics(strong('*', '*x**'))
    expect(source).toBe(writeWithDiagnostics(strong('**x**')).source)
    expect(format(source)).toBe(source)
  })

  it('skip the attributes of a note that spell the same text', () => {
    const caps = (): Inline => ({ type: 'small_caps', children: [text('_x_')] })
    const note: Inline = { type: 'inline_footnote', children: [text('y')], attrs: { keyValues: [['a', '_x_']] } }
    const { source } = writeWithDiagnostics(paragraph(note, caps(), caps()))
    expect(source).toBe('^[y]{a=_x_}\\_x__x_\n')
    expect(format(source)).toBe(source)
  })

  it('do not depend on a flattened title in an earlier block', () => {
    const caps = (value: string): Inline => ({ type: 'small_caps', children: [text(value)] })
    const lossy = paragraph(caps('*'), caps('x'))
    const titled = paragraph(caps('*'), caps('x'))
    titled.children.unshift({ type: 'code_block', title: [{ type: 'code', value: '/' }, text(' z')], value: 'x\n' })
    const alone = writeWithDiagnostics(lossy).source
    expect(writeWithDiagnostics(titled).source.endsWith(`\n\n${alone}`)).toBe(true)
  })
})
