import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const cited = (raw: string): Inline => ({ type: 'citation_group', raw, children: [{ type: 'citation', key: 'j', namespace: 'citation' }] })
const link = (href: string, value = 'OK'): Inline => ({ type: 'link', href, children: [text(value)] })
const shortcut: Inline = { type: 'link', key: 'r', namespace: 'link', refForm: 'shortcut', href: 'u', children: [text('r')] }
const definition: Top = { type: 'link_reference_definition', key: 'r', namespace: 'link', href: 'u' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const tree = (...children: Top[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })

function write(document: DocumentNode): [line: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source.split('\n')[0] ?? '', diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

const lost = (...paths: string[]): string[] => paths.map((path) => `structure-unspellable ${path}`)
const at = (...places: number[]): string[] => lost(...places.map((place) => `/children/0/children/${place}`))
const nested = '[@k, \\] [OK](ka)]'

describe('C2-W-117: a link beside a copied citation (carve#8957)', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['whose source holds the same link', [cited(nested), link('ka')], `\\${nested}[OK](ka)`, at(0)],
    ['without a link', [cited('[@k]'), link('ka')], '\\[@k][OK](ka)', at(0)],
    ['that holds a link in balanced brackets', [cited('[@k, [OK](ka)]'), link('ka')], '\\[@k, [OK](ka)][OK](ka)', at(0)],
    ['behind another citation', [cited('[@k]'), cited('[@k]'), link('ka')], '[@k]\\[@k][OK](ka)', at(0, 1)],
    ['behind another one with a link', [cited(nested), cited(nested), link('ka')], `${nested}\\${nested}[OK](ka)`, at(0, 1)],
    ['that opens in the citation before', [cited('[@k, '), cited('a]'), link('ka')], '\\[@k, a][OK](ka)', at(0, 1)],
    ['between two links', [link('ka'), cited(nested), link('ka')], `[OK](ka)\\${nested}[OK](ka)`, at(1)],
    ['in front of two links', [cited('[@k]'), link('ka'), link('ka')], '\\[@k][OK](ka)[OK](ka)', at(0)],
    ['in a wrapper that is not written', [{ type: 'small_caps', children: [cited('[@k]')] }, link('ka')], '\\[@k][OK](ka)',
      lost('/children/0/children/0', '/children/0/children/0/children/0')],
    ['with a closing bracket in a code span', [cited('[@k, `]`]'), link('ka')], '\\[@k, `]`][OK](ka)', at(0)],
    ['with a closing bracket in an autolink', [cited('[@k, <http://a.b/]>]'), link('ka')], '\\[@k, <http://a.b/]>][OK](ka)', at(0)],
    ['whose target is a text', [cited('[@k, \\] [OK]('), text('ka'), cited(')]'), link('ka')], '\\[@k, \\] \\[OK](ka)][OK](ka)', at(0, 2)],
    ['around an empty pair', [cited('[@k, \\] [OK]'), { type: 'emphasis', children: [] }, cited('(ka)]'), link('ka')],
      '\\[@k, \\] [OK]\\(ka)][OK](ka)', at(0, 1, 2)],
    ['behind a shortcut reference', [shortcut, cited('[x]')], '[r]\\[x]', at(1)],
  ])('keeps the link of a citation %s', (_, children, source, losses) => {
    expect(write(tree(paragraph(...children), definition))).toEqual([source, losses])
  })

  it('keeps the link that the issue names in the read-back', () => {
    const { source } = writeWithDiagnostics(tree(paragraph(cited(nested), link('ka'))))
    const [read] = parse(source).children
    expect(read?.type === 'paragraph' ? read.children.at(-1) : undefined).toMatchObject({ type: 'link', href: 'ka' })
  })

  it.each<[string, Inline[], string]>([
    ['with a text between them', [cited('[@k]'), text('x'), link('ka')], '[@k]x[OK](ka)'],
    ['that stands behind it', [link('ka'), cited('[@k]')], '[OK](ka)[@k]'],
    ['whose source ends in a target', [cited('[@k](u)'), link('ka')], '[@k](u)[OK](ka)'],
  ])('adds no backslash to a citation beside a link %s', (_, children, source) => {
    expect(write(tree(paragraph(...children)))[0]).toBe(source)
  })

  it.each<[string, Inline[], string, string[]]>([
    // The backslash would leave the bracket of the span to the closing one of the citation.
    ['in a span', [{ type: 'span', attrs: { classes: ['s'] }, children: [cited(nested), link('ka')] }], `[${nested}[OK](ka)]{.s}`,
      lost('/children/0/children/0/children/0', '/children/0/children/0/children/1')],
    ['whose bracket opens inside of its source', [cited('see [@k]'), link('ka')], 'see [@k][OK](ka)', at(0, 1)],
    ['whose source ends in a backslash', [cited('[@k]\\'), link('ka')], '[@k]\\[OK](ka)', at(0, 1)],
    ['but keeps it beside a span that reads as text in either form', [cited('[@k]'), link('ka'), { type: 'span', attrs: { classes: ['s'] }, children: [cited('x]')] }],
      '\\[@k][OK](ka)[x]]{.s}', at(0).concat(lost('/children/0/children/2/children/0'))],
  ])('reports the link of a citation %s', (_, children, source, losses) => {
    expect(write(tree(paragraph(...children)))).toEqual([source, losses])
  })

  it('keeps the links beside one that no spelling keeps', () => {
    const [good, bad] = [paragraph(cited('[@k]'), link('ka')), paragraph(cited('see [@k]'), link('kb'))]
    const { source, diagnostics } = writeWithDiagnostics(tree(good, bad, good))
    expect(source).toBe('\\[@k][OK](ka)\n\nsee [@k][OK](kb)\n\n\\[@k][OK](ka)\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(
      ['/children/0/children/0', '/children/1/children/0', '/children/1/children/1', '/children/2/children/0'])
  })

  it('keeps such a link beside code spans that no source keeps apart', () => {
    const code: Inline = { type: 'code', value: 'a' }
    expect(write(tree(paragraph(cited('[@k]'), link('ka'), code, code, text('x'), link('kb')))))
      .toEqual(['\\[@k][OK](ka)`aa`x[OK](kb)', at(0, 3)])
  })

  it.each<[string, Inline[], string]>([
    ['starts like a comment', [text('x'), cited(`%% ${nested}`), link('ka')], '/children/0/children/2'],
    ['starts like a code block', [text('x'), cited(`\`\`\`${nested}`), link('ka')], '/children/0/children/2'],
    ['stands in two citations around an empty text', [cited('[@k, \\] [OK]'), text(''), cited('(ka)]'), link('ka')], '/children/0/children/3'],
    ['is closed by a text', [cited('[@k, \\] [OK](ka'), text(')'), cited(']'), link('ka')], '/children/0/children/3'],
    ['goes on in a wrapper that is not written',
      [cited('[@k, \\] [OK]'), { type: 'small_caps', children: [cited('(ka)]')] }, link('ka')], '/children/0/children/2'],
  ])('is not silent about a link where a copied one %s', (_, children, path) => {
    const { source, diagnostics } = writeWithDiagnostics(tree(paragraph(...children)))
    const [read] = parse(source).children
    const last = read?.type === 'paragraph' ? read.children.at(-1) : undefined
    expect(last?.type === 'link' || diagnostics.some((entry) => entry.path === path)).toBe(true)
  })

  it('reports a link whose text and neighbors match those of a copied one', () => {
    const children = [text('OKOKOKOK'), cited('see [[OK](ka)]'), link('ka'), text('kakakaka')]
    expect(write(tree(paragraph(...children)))).toEqual(['OKOKOKOKsee [[OK](ka)][OK](ka)kakakaka', at(1, 2)])
  })

  it.each<[string, Inline[], Inline[]]>([
    ['reads as a comment', [cited('%% [OK](ka)')], [link('ka')]],
    ['takes a backslash in front of its definition', [cited('[r]: x'), link('kb')], [shortcut]],
  ])('reports no link in a later paragraph where a copied source %s', (_, first, second) => {
    const { source, diagnostics } = writeWithDiagnostics(tree(paragraph(...first), paragraph(...second), definition))
    expect(parse(source).children.at(-2)).toMatchObject({ type: 'paragraph', children: [{ type: 'link' }] })
    expect(diagnostics.filter(({ path }) => path?.startsWith('/children/0') !== true)).toEqual([])
  })

  const full: Inline = { type: 'link', key: 'r', namespace: 'link', refForm: 'full', href: 'u', children: [text('t')] }
  it.each<[string, Inline, Inline]>([
    ['the label of a reference', full, cited('[r]')],
    ['a tooltip', { type: 'link', href: 'z', tooltip: 'see [@k]!', children: [text('t')] }, cited('see [@k]!')],
    ['the tooltip of an image', { type: 'image', src: 'i', alt: 'x', tooltip: 'see [@k]!' }, cited('see [@k]!')],
    ['an attribute', { type: 'link', href: 'z', attrs: { keyValues: [['title', '[@k](u)']] }, children: [text('t')] }, cited('[@k](u)')],
  ])('reports no node where %s holds the source of a later citation', (_, node, citation) => {
    expect(write(tree(paragraph(node, text(' '), citation), definition))[1]).toEqual(at(2))
  })

  it('reports no definition whose target ends like a later citation', () => {
    const own: Top = { type: 'link_reference_definition', key: 'r', namespace: 'link', href: 'https://m.example/@k' }
    expect(write(tree(own, paragraph(cited('@k'), text(' '), cited('[@j](v)'))))[1]).toEqual(lost('/children/1/children/0', '/children/1/children/2'))
  })

  it.each<[string, Inline, Inline[], number[]]>([
    // The definition writes the tooltip, not the reference.
    ['the tooltip of a reference', { ...full, tooltip: 'guide' }, [text(' x '), cited('`'), link('ka'), cited('`'), text(' the guide '), link('ka')], [2, 3, 4]],
    ['such a tooltip between two links', { ...full, tooltip: 'guide' },
      [text(' '), link('ka', 'one'), text(' '), cited('[@k, [OK](ka)]'), text(' guide '), link('ka', 'two')], [4]],
  ])('finds the links behind a text that holds %s', (_, reference, children, places) => {
    expect(write(tree(paragraph(reference, ...children), { ...definition, tooltip: 'guide' } as Top))[1]).toEqual(at(...places))
  })

  it('finds the links behind a text that holds an attribute without a place', () => {
    const lossy: Inline = { type: 'text', value: 'q', attrs: { classes: ['zed'] } }
    const { diagnostics } = writeWithDiagnostics(
      tree(paragraph(lossy), paragraph(link('ka', 'one'), text(' '), cited('[@k, [OK](ka)]'), text(' zed '), link('ka', 'two'))))
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/attrs', '/children/1/children/2'])
  })

  it('reports the lost one of two places of the same node', () => {
    const shared = link('ka')
    const { diagnostics } = writeWithDiagnostics(tree(paragraph(shared), paragraph(cited('`'), shared, cited('`'))))
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/1/children/0', '/children/1/children/1', '/children/1/children/2'])
  })

  it('names the lost one of two links that are alike', () => {
    const span: Inline = { type: 'span', attrs: { classes: ['s'] }, children: [link('ka'), { type: 'highlight', children: [link('ka')] }] }
    const { source, diagnostics } = writeWithDiagnostics(tree(paragraph(cited('[[OK](ka)]'), span)))
    const unique = structuredClone(span)
    if (unique.type === 'span' && unique.children[0]?.type === 'link') unique.children[0].href = 'kb'
    const other = writeWithDiagnostics(tree(paragraph(cited('[[OK](ka)]'), unique)))
    expect(other.source.replace('kb', 'ka')).toBe(source)
    expect(diagnostics.map(({ path }) => path)).toEqual(other.diagnostics.map(({ path }) => path))
  })

  it('reports no definition where a copied source looks like one', () => {
    expect(write(tree(paragraph(text('see '), cited('[r]: x')), definition))[1]).toEqual(at(1))
  })

  it('takes time linear in the citations', () => {
    const pairs = (count: number): DocumentNode => tree(...Array.from({ length: count }, () => paragraph(cited(nested), link('ka'))))
    const [small, large] = [pairs(20), pairs(160)]
    expect(linearityExcess(() => writeWithDiagnostics(small), () => writeWithDiagnostics(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  }, 30_000)

  it('leaves the tree as it is', () => {
    const document = tree(paragraph(cited(nested), link('ka')))
    const before = structuredClone(document)
    writeWithDiagnostics(document)
    expect(document).toEqual(before)
  })
})
