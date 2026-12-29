import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, parseWithLayout, writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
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

  const br: Inline = { type: 'hard_break' }
  const row = (...cells: Inline[][]): Block => ({ type: 'table', columns: cells.map(() => ({ type: 'table_column' })), children: [{ type: 'table_body',
    children: [{ type: 'table_row', children: cells.map((children) => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })) }] }] })
  const note = (title: Inline[], ...children: Block[]): Block => ({ type: 'admonition', kind: 'note', title, children })

  // The last paragraph of each holds the one lost name.
  it.each<[string, Top[]]>([
    ['a continuation row', [row([text('a'), br, mention('amy')], [mention('ben')])]],
    ['a critic comment', [paragraph({ type: 'critic_comment', value: 'fix' }, text(' '), tag('todo'))]],
    ['a raw block', [{ type: 'raw_block', format: 'html', value: '<p>@amy</p>\n' }, paragraph(mention('amy'))]],
    ['a continuation row and a sign behind it', [row([text('Lead'), br, mention('amy')], [text('writes docs')]), paragraph(text('@ home'))]],
    ['the word of its container', [{ type: 'admonition', kind: 'note', children: [paragraph(mention('note'), text(' '), mention('note1'))] }]],
    ['the key of its footnote', [{ type: 'footnote', key: 'bob', namespace: 'footnote', children: [paragraph(mention(), text(' '), mention('b'))] }]],
    ['an include', [{ type: 'include', path: '@amy.crv' }, paragraph(mention('amy'))]],
  ])('has no report for a kept one beside %s', (_, blocks) => {
    const document = tree(...blocks, paragraph(text('x'), mention('zoe')))
    expect(writeWithDiagnostics(document).diagnostics.map(({ path }) => path)).toEqual([`/children/${blocks.length}/children/1`])
  })

  it('is reported where the source escapes it for a letter that it shares with a definition', () => {
    const row = cell(text('x'), cited('%%'), cited('@bob'))
    const definition: Top = { type: 'link_reference_definition', namespace: 'link', key: 'b', href: 'b' }
    const [source, reports] = write(tree(row, definition, paragraph(mention())), ['/children/2/children/0'])
    expect([source, reports]).toEqual(['| x%%@bob |\n\n[b]: b\n\n\\@bob\n', ['structure-unspellable /children/2/children/0']])
  })

  it.each(['/etc', '\u{1f600}'])('is reported as a whole where %s is no name', (value) => {
    const [, reports] = write(tree(paragraph(cited('[@k]'), text(' '), mention(value))), [at(2)])
    expect(reports).toEqual(lost(2))
  })

  it('has no report for one in the source that a sidecar holds for a reference', () => {
    const { tree: document, layout } = parseWithLayout('[a @bob][z]\n')
    const [block] = document.children
    const link = block?.type === 'paragraph' ? block.children[0] : undefined
    if (link?.type !== 'link') throw new Error('Expected a link')
    link.children.splice(1, 0, cited('%%'), mention('eve'))
    const { source, diagnostics } = writeWithDiagnostics(document, { layout })
    expect(source).toBe('[a @bob][z]\n')
    expect(diagnostics.map(({ path }) => path)).toEqual([`${at(0)}/children/1`, `${at(0)}/children/2`])
  })

  it('is reported with a sidecar that holds no source for it', () => {
    const { tree: document, layout } = parseWithLayout('::: note "@bob"\n@bob\n:::\n')
    const [block] = document.children
    if (block?.type !== 'admonition') throw new Error('Expected an admonition')
    block.title?.push(br, text('q'))
    const plain = writeWithDiagnostics(document)
    const { source, diagnostics } = writeWithDiagnostics(document, { layout })
    expect([source, diagnostics]).toEqual([plain.source, plain.diagnostics])
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/title', '/children/0/title/0'])
  })

  it('is reported behind a copied citation that a continuation row moves', () => {
    const document = tree(row([text('a'), br, text('abcdefgh')], [cited('[@bob]')]), paragraph(cited('[@k]'), text(' x'), mention()))
    expect(write(document, ['/children/1/children/2'])).toEqual(['| a\\ | [@bob] |\n+ abcdefgh | |\n\n[@k] x@bob\n',
      ['structure-unspellable /children/1/children/2']])
  })

  it('is reported below a caption whose number reads as an equal tag', () => {
    const image: Inline = { type: 'image', src: 'b', alt: 'a' }
    const caption = paragraph(text('Figure '), { type: 'caption_number', n: 1 }, text('t'))
    const figure: Block = { type: 'paragraph', role: 'image', children: [image], caption: { type: 'caption', children: [caption] } }
    const document = tree(figure, paragraph(cited('[@k]'), text(' x'), tag()))
    expect(write(document, ['/children/1/children/2'])).toEqual(['![a](b)\n^ Figure #t\n\n[@k] x#t\n',
      ['structure-unspellable /children/1/children/2']])
  })

  it('counts the work of the second write', () => {
    const repaired = (before: string): number =>
      writeTreeWithStats(tree(paragraph(cited('[@bob]'), text(before), mention())), undefined).stats.repaired
    expect(repaired(' x')).toBe(2 * repaired(' '))
  })

  it.each<[string, Inline, string]>([
    ['code', { type: 'code', value: 'a @bob' }, '`a @bob`'],
    ['math', { type: 'math', display: false, value: ' @bob ' }, '$` @bob `'],
  ])('is reported in front of %s that a copied source opens, with an equal name in it', (_, node, end) => {
    const [source, reports] = write(tree(paragraph(cited('`'), text('x'), mention(), text(' runs '), node)), [at(2)])
    expect([source, reports]).toEqual([`\`x@bob runs ${end}\n`, [`structure-unspellable ${at(2)}`]])
  })

  it('has no report for one in a caption below a comment that the group cannot hold', () => {
    const group: Block = { type: 'figure_group', children: [{ type: 'comment', form: 'block', value: '@amy' }],
      caption: { type: 'caption', children: [paragraph(mention('amy'))] } }
    expect(writeWithDiagnostics(tree(group)).diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0', '/children/0/caption'])
  })

  it.each([['equal', 'amy'], ['similar', 'ann'], ['other', 'eve']])('is reported in a title that is left out, with an %s one below it', (_, other) => {
    const [source, reports] = write(tree(note([mention('amy'), br, text('q')], paragraph(mention(other)))), ['/children/0/title/0', '/children/0/children/0/children/0'])
    expect(source).toBe(`::: note\n@${other}\n:::\n`)
    expect(reports).toEqual(['structure-unspellable /children/0/title/0'])
  })

  it('has no report below a title that is left out and holds it as text', () => {
    const { diagnostics } = writeWithDiagnostics(tree(note([text(' @amy '), br, text('q')], paragraph(mention('amy'), text(' hi')))))
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/title'])
  })

  it('costs linear time', () => {
    const build = (size: number): DocumentNode =>
      tree(...Array.from({ length: size }, () => paragraph(cited('[@bob]'), text(' x'), mention(), text(' '), mention())))
    const [small, large] = [build(50), build(400)]
    expect(linearityExcess(() => writeWithDiagnostics(small), () => writeWithDiagnostics(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  }, 60_000)
})
