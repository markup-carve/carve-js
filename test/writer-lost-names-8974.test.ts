import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const cited = (raw: string): Inline => ({ type: 'citation_group', raw, children: [{ type: 'citation', key: 'k', namespace: 'citation' }] })
const mention = (target = 'bob'): Inline => ({ type: 'mention', kind: 'user', target })
const tag = (name = 't'): Inline => ({ type: 'tag', name })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const tree = (...children: Top[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })

/** The source of `document`, and the reports for its mentions and tags. */
function write(document: DocumentNode, names: readonly string[]): [source: string, reports: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  const isNamed = (path: string): boolean => names.some((name) => path === name || path.startsWith(`${name}/`))
  return [source, diagnostics.flatMap(({ code, path = '' }) => isNamed(path) ? [`${code} ${path}`] : [])]
}

function namesIn(source: string): string[] {
  return parse(source).children.flatMap((block) => block.type !== 'paragraph' ? [] : block.children.flatMap((node) =>
    node.type === 'mention' ? [`@${node.target}`] : node.type === 'tag' ? [`#${node.name}`] : []))
}

const at = (place: number): string => `/children/0/children/${place}`
const lost = (place: number): string[] => [`structure-unspellable ${at(place)}`]

describe('C2-W-117: a lost mention or tag beside a copied citation (carve#8974)', () => {
  it.each(['[z]: q', 'q', '1. q', '[^1]: q'])('is reported where the citation gives an equal one, in front of %s', (raw) => {
    for (const [name, copied, spelled] of [[mention(), '[@bob]', '@bob'], [tag(), '[@k #t]', '#t']] as const) {
      const document = tree(paragraph(cited(copied), text(' x'), name), paragraph(cited(raw)))
      const [source, reports] = write(document, [at(2)])
      expect(source).toBe(`${copied} x${spelled}\n\n${raw}\n`)
      expect(namesIn(source).filter((found) => found === spelled)).toHaveLength(1)
      expect(reports).toEqual(lost(2))
    }
  })

  it.each<[string, Inline[], number[], string, string[]]>([
    ['without an equal one', [cited('[@k]'), text(' x'), mention()], [2], '[@k] x@bob', lost(2)],
    ['behind one that is kept', [cited('[@bob]'), text(' '), mention(), text(' x'), mention()], [2, 4], '[@bob] @bob x@bob', lost(4)],
    ['in front of one that is kept', [cited('[@bob]'), text(' x'), mention(), text(' '), mention()], [2, 4], '[@bob] x@bob @bob', lost(2)],
    ['in front of the citation', [text('x'), mention(), text(' '), cited('[@bob]')], [1], 'x@bob [@bob]', lost(1)],
    ['behind a text that spells it', [cited('[@k]'), text(' @bob x'), mention()], [2], '[@k] \\@bob x@bob', lost(2)],
    ['behind one that grew to an equal one', [mention(), text('s '), cited('x'), mention('bobs')], [0, 3], '@bobs x@bobs',
      [`field-unspellable ${at(0)}/target`, ...lost(3)]],
    ['that no source gives', [cited('[@k]'), text(' '), mention('12')], [2], '[@k] @12', lost(2)],
  ])('is reported %s', (_, children, names, line, reports) => {
    expect(write(tree(paragraph(...children)), names.map(at))).toEqual([`${line}\n`, reports])
  })

  it('is reported at each place of a node that stands twice', () => {
    const shared = mention()
    const document = tree(paragraph(cited('[@bob]'), text(' '), shared, text(' x'), shared, text(' y'), shared))
    expect(write(document, [at(2), at(4), at(6)])).toEqual(['[@bob] @bob x@bob y@bob\n', [...lost(4), ...lost(6)]])
  })

  it('has no report where the source gives it back', () => {
    const pair: Inline = { type: 'strong', children: [mention()] }
    const names = [at(2), `${at(4)}/children/0`]
    expect(write(tree(paragraph(cited('[@bob]'), text(' '), mention(), text(' x'), pair)), names)).toEqual(['[@bob] @bob x{*@bob*}\n', []])
  })

  it('has a report for its value where the letters behind it join it', () => {
    const document = tree(paragraph(cited('[@bob]'), text(' x'), mention(), text(' '), mention(), text('s')))
    expect(write(document, [at(2), at(4)])).toEqual(['[@bob] x@bob @bobs\n', [...lost(2), `field-unspellable ${at(4)}/target`]])
  })

  it('is reported behind a long part of the source without letters', () => {
    const breaks = Array.from({ length: 300 }, (): Block => ({ type: 'thematic_break' }))
    const name = '/children/300/children/2'
    expect(write(tree(...breaks, paragraph(cited('[@bob]'), text(' x'), mention())), [name])[1]).toEqual([`structure-unspellable ${name}`])
  })

  it('is reported where an equal one stands in a tooltip that reads as text', () => {
    const link: Inline = { type: 'link', href: 'u', tooltip: '@bob', children: [text('x'), mention(), cited(']')] }
    const name = `${at(0)}/children/1`
    expect(write(tree(paragraph(link)), [name])).toEqual(['[x@bob]](u "@bob")\n', [`structure-unspellable ${name}`]])
  })

  it('is reported in the fallback that stands for a block extension', () => {
    const extension: Block = { type: 'block_extension', name: 'x.y', version: '1', children: [],
      fallback: [paragraph(text('hi x'), mention())], source: { form: 'div', name: 'div', body: 'q' } }
    const document: DocumentNode = { ...tree(extension), extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] }
    const name = '/children/0/fallback/0/children/1'
    expect(write(document, [name])).toEqual(['hi x@bob\n', [`structure-unspellable ${name}`]])
  })

  const withAttributes = (attrs: NonNullable<Inline['attrs']>): Inline => ({ ...mention('al'), attrs })
  const definition: Top = { type: 'abbreviation_def', key: 'HTM', namespace: 'abbr', expansion: '@bob' }
  const cell = (...children: Inline[]): Block => ({ type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body',
    children: [{ type: 'table_row', children: [{ type: 'table_cell', header: false, children: [paragraph(...children)] }] }] }] })

  // Each of these holds the letters of the kept name in a part that is not written, or not as a name.
  it.each<[string, Top[], string]>([
    ['a definition that is not written', [{ type: 'citation_definition', key: 'k', namespace: 'citation', children: [mention()] }, paragraph(mention())],
      '/children/1/children/0'],
    ['a title that is not written', [{ type: 'admonition', kind: 'note', title: [text('see '), mention(), { type: 'soft_break' }, text('q')],
      children: [paragraph(text('hi '), mention())] }], '/children/0/children/0/children/1'],
    ['a comment that is not written', [cell(text('1'), mention(), { type: 'comment', form: 'line', value: '@bob' }), paragraph(mention())],
      '/children/1/children/0'],
    ['its own attribute, equal to a later text', [paragraph(cited('[@k]'), text(' '), withAttributes({ keyValues: [['title', 'a']] }), text(' has a cat'))], at(2)],
    ['its own attribute, equal to a later tag', [paragraph(withAttributes({ id: 'bob' }), text(' '), tag('bob'), text(' x'), tag('bob'))], at(2)],
    ['an attribute of a node beside it', [paragraph({ type: 'small_caps', attrs: { id: 'bob' }, children: [text('q')] }, text(' '), tag('bob'), tag('bob'))], at(2)],
    ['the expansion of an abbreviation', [definition, paragraph(mention(), mention())], '/children/1/children/0'],
  ])('has no report for one that is kept beside %s', (_, blocks, kept) => {
    const [, reports] = write(tree(...blocks), [kept])
    expect(reports.filter((report) => !report.endsWith('/attrs'))).toEqual([])
  })

  it('costs linear time', () => {
    const build = (size: number): DocumentNode =>
      tree(...Array.from({ length: size }, () => paragraph(cited('[@bob]'), text(' x'), mention(), text(' '), mention())))
    const [small, large] = [build(50), build(400)]
    expect(linearityExcess(() => writeWithDiagnostics(small), () => writeWithDiagnostics(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  }, 60_000)
})
