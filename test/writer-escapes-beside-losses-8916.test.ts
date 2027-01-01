// C2-W-002, C2-W-117: a loss that no spelling avoids is reported, and the texts beside it still take their escapes (carve#8916).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { documentOf, paragraph } from './support/tree.ts'

const ARROW = '\\<\\=\\=\\=\\>'
const text = (value: string): Inline => ({ type: 'text', value })
const softBreak: Inline = { type: 'soft_break' }
const arrow = (): Block => paragraph(text('<===>'))
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const heading = (level: number, ...children: Inline[]): Block => ({ type: 'heading', level, children })
const loose = (...children: Block[]): Block => ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
  children: [{ type: 'list_item', children }] })
const labeled = (...children: Block[]): Block => ({ type: 'div', groupLabel: 'a]b', children })

const field = (path: string): string => `field-unspellable ${path}`
const node = (path: string): string => `structure-unspellable ${path}`

function write(tree: DocumentNode, options?: Parameters<typeof writeWithDiagnostics>[1]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree, options)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a text beside a loss that no spelling avoids', () => {
  it('reads back beside a CR at the end of a line', () => {
    expect(write(documentOf(quote(paragraph(text('a\r')), arrow()))))
      .toEqual([`> a\r\n>\n> ${ARROW}\n`, [field('/children/0/children/0/children/0/value')]])
  })

  it('reads back in front of a soft break at the end of its block', () => {
    expect(write(documentOf(paragraph(text('[z](u)')), paragraph(text('<===>'), softBreak))))
      .toEqual([`\\[z](u)\n\n${ARROW}\n`, [node('/children/1/children/1')]])
    expect(write(documentOf(heading(2, text('<===>'), softBreak)))).toEqual([`== ${ARROW}\n`, [node('/children/0/children/1')]])
  })

  it('reads back behind a soft break at the start of its paragraph', () => {
    const lost = paragraph(softBreak, text('<===>'))
    expect(write(documentOf(lost))).toEqual([`${ARROW}\n`, [node('/children/0/children/0')]])
    expect(write(documentOf(paragraph(softBreak, softBreak, text('<===>'))))).toEqual([`${ARROW}\n`, [node('/children/0/children/1')]])
    expect(write(documentOf(paragraph(softBreak, { type: 'strong', children: [text('<===>')] }))))
      .toEqual([`*${ARROW}*\n`, [node('/children/0/children/0')]])
    expect(write(documentOf(quote(paragraph(text('x')), lost))))
      .toEqual([`> x\n>\n> ${ARROW}\n`, [node('/children/0/children/1/children/0')]])
    expect(write(documentOf({ type: 'div', children: [lost] })))
      .toEqual([`:::\n${ARROW}\n:::\n`, [node('/children/0/children/0/children/0')]])
  })

  it('keeps the attributes of a paragraph that starts with a soft break', () => {
    expect(write(documentOf({ ...paragraph(softBreak, text('<===>')), attrs: { id: 'a' } })))
      .toEqual([`{#a}\n${ARROW}\n`, [node('/children/0/children/0')]])
  })

  it('reports a lost soft break with attributes at the break (C2-W-124)', () => {
    const named = (): Inline => ({ type: 'soft_break', attrs: { id: 'b' } })
    const attrs = (at: number): string => field(`/children/0/children/${at}/attrs`)
    expect(write(documentOf(paragraph(named(), softBreak, text('<===>')))))
      .toEqual([`${ARROW}\n`, [attrs(0), node('/children/0/children/1')]])
    expect(write(documentOf(paragraph(named(), named(), text('<===>'))))[1]).toEqual([attrs(0), node('/children/0/children/1')])
    expect(write(documentOf(paragraph(named(), text('<===>'))))).toEqual([`${ARROW}\n`, [node('/children/0/children/0')]])
    expect(write(documentOf(paragraph(text('<===>'), named())))).toEqual([`${ARROW}\n`, [node('/children/0/children/1')]])
    expect(write(documentOf(paragraph(text('<===>'), named(), softBreak))))
      .toEqual([`${ARROW}\n`, [node('/children/0/children/1'), node('/children/0/children/2')]])
  })

  it('keeps the blank line of a leading soft break where the text needs no more escapes', () => {
    expect(write(documentOf(paragraph(softBreak, text('... a')))))
      .toEqual(['\n\\... a\n', [node('/children/0/children/0')]])
  })

  it('reads back in a loose list of one item', () => {
    expect(write(documentOf(loose(arrow())))).toEqual([`- ${ARROW}\n`, [field('/children/0/spacing')]])
  })

  it('reads back beside an empty paragraph', () => {
    expect(write(documentOf(quote(paragraph(), arrow())))).toEqual([`> ${ARROW}\n`, [node('/children/0/children/0')]])
    expect(write(documentOf(quote(paragraph(), paragraph(text('...'))))))
      .toEqual(['> \\...\n', [node('/children/0/children/0')]])
  })

  it('reads back in a heading below the last level', () => {
    expect(write(documentOf(heading(77, text('<===>'))))).toEqual([`====== ${ARROW}\n`, [field('/children/0/level')]])
  })

  it('reads back in a div whose label is lost, with no report of its own', () => {
    expect(write(documentOf(labeled(arrow())))).toEqual([`:::\n${ARROW}\n:::\n`, [field('/children/0/groupLabel')]])
    expect(write(documentOf(labeled(paragraph(text('1. n')), paragraph(text('!='))))))
      .toEqual([':::\n1\\. n\n\n\\!=\n:::\n', [field('/children/0/groupLabel')]])
  })

  it('reads back in a directive that loses its target', () => {
    expect(write(documentOf({ type: 'directive', kind: 'toc', tocTarget: 'figures', children: [arrow()] })))
      .toEqual([`::: toc\n${ARROW}\n:::\n`, [field('/children/0/tocTarget')]])
  })
})

describe('a text beside a loss that splits or joins its block', () => {
  const code = (value: string): Inline => ({ type: 'code', value })
  const comment: Inline = { type: 'comment', form: 'line', value: ' c' }
  const gap = (): Inline[] => [{ type: 'soft_break' }, { type: 'soft_break' }]
  const undescribed = (...children: Block[]): Block =>
    ({ type: 'definition_list', children: [{ type: 'definition_description', children }] })

  it('reads back behind and in front of two soft breaks', () => {
    expect(write(documentOf(paragraph(text('a'), ...gap(), text('<===>')))))
      .toEqual([`a\n\n${ARROW}\n`, [node('/children/0/children/2')]])
    expect(write(documentOf(paragraph(text('<===>'), ...gap(), text('a')))))
      .toEqual([`${ARROW}\n\na\n`, [node('/children/0/children/2')]])
    expect(write(documentOf(heading(2, text('a'), ...gap(), text('<===>')))))
      .toEqual([`== a\n\n   ${ARROW}\n`, [node('/children/0/children/2')]])
    expect(write(documentOf(heading(7, text('<===>'), ...gap(), text('!=')))))
      .toEqual([`====== ${ARROW}\n\n       \\!=\n`, [field('/children/0/level'), node('/children/0/children/2')]])
  })

  it('reads back behind a line comment at the start of its block', () => {
    expect(write(documentOf(paragraph(comment, softBreak, text('<===>')))))
      .toEqual([`%%  c\n${ARROW}\n`, [node('/children/0/children/0')]])
    expect(write(documentOf(loose(paragraph(text('x')), paragraph(comment, softBreak, text('<===>')))))[0])
      .toBe(`- x\n\n  %%  c\n  ${ARROW}\n`)
  })

  it('reads back behind code spans that join', () => {
    expect(write(documentOf(paragraph(code('a'), code('b'), text('<===>')))))
      .toEqual([`\`ab\`${ARROW}\n`, [node('/children/0/children/1')]])
    expect(write(documentOf(paragraph({ type: 'link', href: 'u', children: [code('a'), code('b'), text('<===>')] }))))
      .toEqual([`[\`ab\`${ARROW}](u)\n`, [node('/children/0/children/0/children/1')]])
  })

  it('reads back in a description without a term', () => {
    expect(write(documentOf(undescribed(arrow())))).toEqual([`: ${ARROW}\n`, [node('/children/0')]])
    expect(write(documentOf(quote(undescribed(arrow()))))).toEqual([`> : ${ARROW}\n`, [node('/children/0/children/0')]])
  })

  it('reads back in another block than the loss', () => {
    const split = paragraph(text('a'), ...gap(), text('b'))
    expect(write(documentOf(quote(split, arrow(), paragraph(text('a -- b'))))))
      .toEqual([`> a\n>\n> b\n>\n> ${ARROW}\n>\n> a -\\- b\n`, [node('/children/0/children/0/children/2')]])
  })

  it('reads back beside a lost block at the end of its group or of an item', () => {
    const list: Block = { type: 'definition_list', children: [{ type: 'definition_term', children: [text('x')] },
      { type: 'definition_description', children: [arrow()] }] }
    expect(write(documentOf(list, paragraph()))).toEqual([`:: x\n: ${ARROW}\n`, [node('/children/1')]])
    const items: Block = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [
      { type: 'list_item', children: [arrow()] }, { type: 'list_item', children: [paragraph(text('a')), paragraph(softBreak)] }] }
    expect(write(documentOf(items))[0]).toBe(`- ${ARROW}\n- a\n`)
  })

  it('reads back in a line block', () => {
    const line = (...children: Inline[]) => ({ type: 'line' as const, children })
    expect(write(documentOf({ type: 'line_block', children: [line(text('<===>')), line(code('a'), code('b'), text('<===>'))] })))
      .toEqual([`::: |\n${ARROW}\n\`ab\`${ARROW}\n:::\n`, [node('/children/0/children/1/children/1')]])
  })

  it('keeps the smart punctuation of the tree and reports the text that no escape helps', () => {
    const sign: Inline = { type: 'smart_punctuation', kind: 'not_equal', glyph: '\u2260', source: '!=' }
    expect(write(documentOf(quote(paragraph(text('x'), ...gap(), text('y')), paragraph(text('===>'), sign)))))
      .toEqual(['> x\n>\n> y\n>\n> \\===>!=\n', [node('/children/0/children/0/children/2'), field('/children/0/children/1/children/0/value')]])
  })

  it('reports the mark around a lost break where it stood around another content', () => {
    const span: Inline = { type: 'span', attrs: { id: 'i' }, children: [text('<-->'), ...gap(), text('[z](u)')] }
    const [source, reports] = write(documentOf(paragraph(text('a'), ...gap(), text('b')), paragraph(span)))
    expect(source).toContain('[\\<-\\->\n\n')
    expect(parse(source).children.flatMap((block) => block.type === 'paragraph' ? block.children : [])
      .some(({ type }) => type === 'smart_punctuation' || type === 'link')).toBe(false)
    expect(reports.some((report) => report.includes('/children/1/children/0'))).toBe(true)
  })

  it('keeps the report of a level beside another loss', () => {
    expect(write(documentOf(quote(paragraph(text('x'), ...gap(), text('y')), heading(9, text('z'))))))
      .toEqual(['> x\n>\n> y\n>\n> ====== z\n', [node('/children/0/children/0/children/2'), field('/children/0/children/1/level')]])
  })

  it('reads back below a text that loses the blank in front of it', () => {
    expect(write(documentOf(paragraph(text(' a'), softBreak, text('<===>')))))
      .toEqual([` a\n${ARROW}\n`, [field('/children/0/children/0/value')]])
    const [source, reports] = write(documentOf(quote(paragraph(text('x'), ...gap(), text('y')), paragraph(text(' <===>')))))
    expect(source).toBe(`> x\n>\n> y\n>\n>  ${ARROW}\n`)
    expect(reports).toEqual([node('/children/0/children/0/children/2'), field('/children/0/children/1/children/0/value')])
  })

  it('takes back the report of a text that reads back after all', () => {
    const broken = (own: string): Block => paragraph(text('a'), softBreak, softBreak, text(own))
    const [source, losses] = write(documentOf(quote(broken('b -- c'), broken('y -- z'))))
    expect(source).toBe('> a\n>\n> b -\\- c\n>\n> a\n>\n> y -\\- z\n')
    expect(losses).toEqual([node('/children/0/children/0/children/2'), node('/children/0/children/1/children/2')])
  })

  it('reads back as a text like a comment behind one that loses its edge', () => {
    const broken = paragraph(text('x'), softBreak, softBreak, text('y'))
    expect(write(documentOf(quote(broken, paragraph(text(' a'), softBreak, text('{% i %}'))))))
      .toEqual(['> x\n>\n> y\n>\n>  a\n> \\{% i %}\n',
        [node('/children/0/children/0/children/2'), field('/children/0/children/1/children/0/value')]])
  })

  it('writes many such texts in linear work', () => {
    const work = (count: number): number => {
      const many = Array.from({ length: count }, (_, at) => paragraph(text(`<===> ${at}`)))
      const { output, stats } = writeTreeWithStats(documentOf(quote(paragraph(text('x'), ...gap(), text('y')), ...many)), undefined)
      expect(output.source).toContain(`${ARROW} ${count - 1}\n`)
      return stats.parses
    }
    expect(work(200)).toBeLessThan(2.5 * work(100))
  })

  it('takes no escape where it reads back bare', () => {
    expect(write(documentOf(paragraph(text('a, (b).'), ...gap(), text('c < d')))))
      .toEqual(['a, (b).\n\nc < d\n', [node('/children/0/children/2')]])
  })

  it('leaves the tree as it was', () => {
    const make = (): DocumentNode => documentOf(quote(paragraph(softBreak, comment, softBreak, text('<===>'), ...gap(),
      code('a'), code('b'), text('!='))))
    const tree = make()
    write(tree)
    expect(JSON.stringify(tree)).toBe(JSON.stringify(make()))
  })
})

describe('several losses in one group', () => {
  it('reads back in a heading below the last level that starts with a soft break', () => {
    expect(write(documentOf(heading(9, softBreak, text('<===>')))))
      .toEqual([`====== ${ARROW}\n`, [field('/children/0/level'), node('/children/0/children/0')]])
  })

  it('reads back in a loose list that an empty text splits', () => {
    const item = (...children: Block[]) => ({ type: 'list_item' as const, children })
    const list: Block = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
      children: [item(arrow(), paragraph(text(''))), item(arrow())] }
    expect(write(documentOf(list))[0]).toBe(`- ${ARROW}\n- ${ARROW}\n`)
    expect(write(documentOf(quote(list)))[0]).toBe(`> - ${ARROW}\n> - ${ARROW}\n`)
  })

  it('reads back at both places of a block that stands twice in the tree', () => {
    const shared = loose(arrow())
    expect(write(documentOf(shared, paragraph(text('a')), shared))[0]).toBe(`- ${ARROW}\n\na\n\n- ${ARROW}\n`)
  })

  it('a loss below a lost field is found by the next write', () => {
    expect(write(documentOf(quote(heading(7, text('<===>'), softBreak)))))
      .toEqual([`> ====== ${ARROW}\n`, [field('/children/0/children/0/level'), node('/children/0/children/0/children/1')]])
  })

  it('each one is reported once, in the order of the document', () => {
    const [source, reports] = write(documentOf(quote(labeled(paragraph(), arrow()), loose(quote(paragraph(), arrow())))))
    expect(source).toBe(`> :::\n> ${ARROW}\n> :::\n>\n> - > ${ARROW}\n`)
    expect(reports).toEqual([field('/children/0/children/0/groupLabel'), node('/children/0/children/0/children/0'),
      field('/children/0/children/1/spacing'), node('/children/0/children/1/children/0/children/0/children/0')])
  })

  it('a text with a stray backtick beside it reads back too', () => {
    const line = paragraph(text('``[z](u)`c`'), softBreak)
    expect(write(documentOf(quote(line, arrow())))[0]).toBe(`> \\\`\\\`\\[z](u)\\\`c\\\`\n>\n> ${ARROW}\n`)
  })

  it('a value that is lost too keeps its report', () => {
    const [source, reports] = write(documentOf(labeled(paragraph(text('<===>'), text('y\r')), paragraph(text('b')))))
    expect(source).toBe(`:::\n${ARROW}y\r\n\nb\n:::\n`)
    expect(reports).toEqual([field('/children/0/groupLabel'), field('/children/0/children/0/children/1/value')])
  })
})

describe('the write beside a loss', () => {
  it('adds no backslash to a text that reads back bare', () => {
    expect(write(documentOf(quote(paragraph(), paragraph(text('a, (b).')), loose(paragraph(text('c < d')))))))
      .toEqual(['> a, (b).\n>\n> - c < d\n', [node('/children/0/children/0'), field('/children/0/children/2/spacing')]])
  })

  it('leaves the tree as it was', () => {
    const make = (): DocumentNode => documentOf(quote(labeled(paragraph(), arrow()), heading(9, text('<===>'), softBreak)), loose(arrow()))
    const tree = make()
    write(tree)
    expect(JSON.stringify(tree)).toBe(JSON.stringify(make()))
    expect(treesEqual(tree, make())).toBe(true)
  })

  it('loses no text that the first write kept', () => {
    const middle = paragraph(text('a'), softBreak, softBreak, text('b'))
    const { source } = writeWithDiagnostics(documentOf(quote(paragraph(), middle, paragraph(text('...a...')))))
    const [read] = parse(source).children
    expect(read?.type === 'block_quote' && read.children.at(-1)).toMatchObject({ children: [{ type: 'text', value: '...a...' }] })
  })

  it('hides no report of a block that still does not read back', () => {
    const named: Block = { ...paragraph(text('')), attrs: { id: 'a' } }
    const last = paragraph(text('`c'), { type: 'soft_break', attrs: { id: 'b' } })
    const list = (...children: Inline[]): Block => ({ type: 'definition_list', children: [{ type: 'definition_term', children },
      { type: 'definition_description', children: [paragraph(text('... a')), named, last] }] })
    expect(write(documentOf(list(softBreak, softBreak, { type: 'non_breaking_space' }, softBreak)))[1]).toContain(node('/children/0'))
    // The breaks in front of the content of a term are what is lost, and the list reads back (C2-W-117, C2-W-124).
    const reports = write(documentOf(list(softBreak, softBreak, text('`c'))))[1]
    expect(reports).toContain(node('/children/0/children/0/children/0'))
    expect(reports).not.toContain(node('/children/0'))
  })

  it('reports the break that no write gives, beside the loss of a level in its list (C2-W-117, C2-W-124)', () => {
    const list: Block = { type: 'definition_list', children: [{ type: 'definition_term', children: [softBreak, text('a')] },
      { type: 'definition_description', children: [heading(9, text('b'))] }] }
    expect(write(documentOf(list))[1]).toEqual([
      node('/children/0/children/0/children/0'), field('/children/0/children/1/children/0/level')])
  })

  it('takes a write that reads back where the first one lost a whole block', () => {
    const term = { type: 'definition_term' as const, children: [softBreak, softBreak, text('`c')] }
    const list: Block = { type: 'definition_list', children: [term,
      { type: 'definition_description', children: [paragraph(text('# h')), paragraph()] }] }
    expect(write(documentOf(list))).toEqual([':: `c\n: \\# h\n',
      [node('/children/0/children/0/children/0'), node('/children/0/children/0/children/1'), node('/children/0/children/1/children/1')]])
    const named: Block = { ...paragraph(softBreak, text('`c'), softBreak), attrs: { id: 'a' } }
    expect(write(documentOf({ type: 'definition_list', children: [] }, named))[0]).toBe('{#a}\n`c\n')
    expect(write(documentOf(quote(heading(2, text('<===>')), heading(2, text(''), softBreak))))[0]).toBe(`> == ${ARROW}\n`)
  })

  it('keeps a list whose term starts with two soft breaks beside other losses', () => {
    const term = { type: 'definition_term' as const, children: [softBreak, softBreak, text('a')] }
    const lines = paragraph({ type: 'soft_break', attrs: { id: 'b' } }, text('y'), softBreak, softBreak)
    const { source } = writeWithDiagnostics(documentOf({ type: 'definition_list', children: [term,
      { type: 'definition_description', children: [quote(lines, paragraph(text(''), softBreak))] }] }))
    expect(source.startsWith(':: a\n: >')).toBe(true)
    expect(parse(source).children).toMatchObject([{ type: 'definition_list' }])
  })

  it('reports an empty text with attributes beside a lost break once', () => {
    const empty: Inline = { type: 'text', value: '', attrs: { id: 'a' } }
    expect(write(documentOf(quote(paragraph(softBreak, empty))))[1])
      .toEqual([node('/children/0/children/0/children/0'), field('/children/0/children/0/children/1/attrs')])
    expect(write(documentOf(quote(paragraph(empty, { type: 'soft_break', attrs: { id: 'b' } }))))[1])
      .toEqual([node('/children/0/children/0/children/0'), node('/children/0/children/0/children/1')])
  })

  it('writes a frozen block', () => {
    const top = heading(9, text('<===>'))
    const tree = documentOf(top, Object.freeze(heading(9, text('<===>'))))
    expect(write(tree)).toEqual([`====== ${ARROW}\n\n====== ${ARROW}\n`, [field('/children/0/level'), field('/children/1/level')]])
    expect(top).toEqual(heading(9, text('<===>')))
  })

  it('reports nothing in what an include reads in', () => {
    const include: Block = { type: 'include', path: 'a.crv', file: 'a.crv', children: [paragraph()] }
    expect(write(documentOf(heading(9, text('a')), include))[1]).toEqual([field('/children/0/level')])
  })

  it('keeps the escapes with a layout', () => {
    const { layout } = parseWithLayout('')
    expect(write(documentOf(quote(paragraph(), arrow())), { layout })[0]).toBe(`> ${ARROW}\n`)
    expect(write(documentOf(loose(arrow())), { layout })[0]).toBe(`- ${ARROW}\n`)
  })
})

describe('a block behind a paragraph that is written as blank lines', () => {
  const blank = (): Block => paragraph(softBreak)
  const lost = node('/children/0/children/0/children/0')
  const cr = (at: number): string => field(`/children/0/children/1/children/${at}/value`)

  it('has no report where it reads back', () => {
    for (const content of [[text('a')], [text(''), text('a')], [{ type: 'strong', children: [text('a')] }], [text('a'), softBreak, text('b')]] as Inline[][]) {
      expect(write(documentOf(quote(blank(), paragraph(...content))))[1]).toEqual([lost])
      expect(write(documentOf({ type: 'div', children: [blank(), paragraph(...content)] }))[1]).toEqual([lost])
    }
    expect(write(documentOf(quote(paragraph(text('x')), blank(), paragraph(text('a'))))))
      .toEqual(['> x\n>\n>\n>\n> a\n', [node('/children/0/children/1/children/0')]])
  })

  it('reports a CR at the end of its line at the value of the text', () => {
    expect(write(documentOf(quote(blank(), paragraph(text(''), text('a\r')))))).toEqual(['>\n>\n> a\r\n', [lost, cr(1)]])
    expect(write(documentOf(quote(blank(), paragraph(text('a\r')))))).toEqual(['>\n>\n> a\r\n', [lost, cr(0)]])
    expect(write(documentOf(quote(blank(), paragraph(text('x'), text('a\r')))))[1]).toEqual([lost, cr(1)])
    expect(write(documentOf(quote(blank(), paragraph(text('a\r'), softBreak, text('b')))))[1]).toEqual([lost, cr(0)])
  })

  it('has no report behind breaks beside empty texts, or behind several such paragraphs', () => {
    expect(write(documentOf(quote(paragraph(softBreak, text('')), paragraph(text('a')))))[1]).toEqual([lost])
    expect(write(documentOf(quote(paragraph(text(''), softBreak), paragraph(text('a')))))[1])
      .toEqual([lost, node('/children/0/children/0/children/1')])
    expect(write(documentOf(quote(paragraph(text(''), softBreak), blank(), paragraph(text('a\r')))))[1])
      .toEqual([lost, node('/children/0/children/0/children/1'), node('/children/0/children/1/children/0'),
        field('/children/0/children/2/children/0/value')])
  })

  it('keeps the report of a field whose attribute line stands above the blank lines', () => {
    const empty: Block = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [] }
    expect(write(documentOf(quote({ ...blank(), lang: 'en' }, paragraph(text('a')), empty)))[1])
      .toEqual([field('/children/0/children/0/lang'), lost, node('/children/0/children/2')])
    expect(write(documentOf(quote(blank(), { ...blank(), attrs: { id: 'i' } })))[1])
      .toEqual([lost, field('/children/0/children/1/attrs'), node('/children/0/children/1/children/0')])
  })

  it('has no report beside a paragraph that two soft breaks split', () => {
    const split = paragraph(text('x'), softBreak, softBreak, text('y'))
    expect(write(documentOf(quote(paragraph(text('\r')), paragraph(text('a')), split, blank())))[1])
      .toEqual([field('/children/0/children/0/children/0/value'), node('/children/0/children/2/children/2'), node('/children/0/children/3/children/0')])
    expect(write(documentOf(quote(blank(), paragraph(text('a')), split, blank())))[1])
      .toEqual([lost, node('/children/0/children/2/children/2'), node('/children/0/children/3/children/0')])
    const below = [node('/children/0/children/0/children/2'), node('/children/0/children/1/children/0'), node('/children/0/children/2/children/0')]
    expect(write(documentOf(quote(split, blank(), blank(), paragraph(text('k')))))[1]).toEqual(below)
    expect(write(documentOf(quote(split, blank(), blank(), { type: 'code_block', value: 'c\n' })))[1]).toEqual(below)
    expect(write(documentOf(quote(blank(), blank(), split, paragraph(text('k')))))[1])
      .toEqual([lost, node('/children/0/children/1/children/0'), node('/children/0/children/2/children/2')])
  })

  it('reports each such paragraph and no text that reads back beside a paragraph that an empty text splits', () => {
    const split = paragraph(text('a'), softBreak, text(''), softBreak, text('b'))
    const [source, reports] = write(documentOf(quote(blank(), blank(), split)))
    expect(source).toBe('>\n>\n>\n>\n> a\n>\n> b\n')
    expect(reports).toEqual([lost, node('/children/0/children/1/children/0'), node('/children/0/children/2/children/2'),
      node('/children/0/children/2/children/3')])
  })

  it('reports the child of each such paragraph behind a text that holds a blank line', () => {
    const value = field('/children/0/children/0/children/0/value')
    const first = (at: number): string => node(`/children/0/children/${at}/children/0`)
    const split = (): Block => paragraph(text('p\n\nq'))
    const empty = (): Block => paragraph(text(''))
    expect(write(documentOf(quote(split(), blank(), empty(), empty())))[1]).toEqual([value, first(1), first(2), first(3)])
    expect(write(documentOf(quote(split(), empty())))).toEqual(['> p\n>\n> q\n', [value, first(1)]])
    expect(write(documentOf(quote(split(), empty(), empty())))).toEqual(['> p\n>\n> q\n', [value, first(1), first(2)]])
  })

  it('reports no block that reads back between a split paragraph and such a paragraph', () => {
    const split = paragraph(text('x'), softBreak, softBreak, text('y'))
    expect(write(documentOf(quote(split, { type: 'code_block', value: 'c\n' }, paragraph(text(''))))))
      .toEqual(['> x\n>\n> y\n>\n> ```\n> c\n> ```\n>\n>\n', [node('/children/0/children/0/children/2'), node('/children/0/children/2/children/0')]])
  })

  it('reports the text of a heading that holds a blank line beside such a paragraph, not the heading', () => {
    const split = heading(2, text('p\n\nq'))
    expect(write(documentOf(quote(blank(), split, paragraph(text('k')))))[1])
      .toEqual([lost, field('/children/0/children/1/children/0/value')])
  })

  it('keeps the escapes of a heading where a later write of its group loses them', () => {
    const split = paragraph({ type: 'strong', children: [text('a'), softBreak, softBreak, text('d')] })
    const [source, reports] = write(documentOf(quote(split, paragraph(), heading(2, text('w<==>')),
      quote(paragraph(text(''), softBreak), paragraph(text('k'))))))
    expect(source).toContain('> == w\\<\\==>\n')
    expect(reports).toEqual([node('/children/0/children/0/children/0/children/2'), node('/children/0/children/1'),
      node('/children/0/children/3/children/0/children/0'), node('/children/0/children/3/children/0/children/1')])
  })

  it('keeps the escapes behind the blank line of a paragraph above such a paragraph', () => {
    const split = paragraph(text('x'), softBreak, softBreak, { type: 'strong', children: [text('a*}b')] })
    expect(write(documentOf(quote(split, blank())))[0]).toContain('> {*a\\*}b*}\n')
  })

  it('takes a line of two CRs and the value of a line comment for no blank line', () => {
    const below = (): Block[] => [paragraph(text('p\n\nq')), blank()]
    const last = [field('/children/0/children/2/children/0/value'), node('/children/0/children/3/children/0')]
    const [source, reports] = write(documentOf(quote(paragraph(text('a\n\r\r\nb')), heading(2, text('w<==>')), ...below())))
    expect(source).toContain('> == w\\<\\==>\n')
    expect(reports).toEqual([field('/children/0/children/0/children/0/value'), ...last])
    const comment: Inline = { type: 'comment', form: 'line', value: 'a\n\nb' }
    expect(write(documentOf(quote(paragraph(text('a'), comment), { type: 'code_block', value: 'c\n' }, ...below())))[1])
      .toEqual([field('/children/0/children/0/children/1/value'), ...last])
  })

  it('reports a node that is lost behind a text with a blank line', () => {
    expect(write(documentOf(paragraph(text('p\n\n'), { type: 'code', value: '' })))[1])
      .toEqual([field('/children/0/children/0/value'), node('/children/0/children/1')])
  })

  it('keeps the escapes of the content behind a text that holds the blank line', () => {
    const value = field('/children/0/children/1/children/0/value')
    const div = (...children: Block[]): Block => ({ type: 'div', children })
    expect(write(documentOf(div(paragraph(), paragraph(text('a\n\n'), text('--'))))))
      .toEqual([':::\na\n\n-\\-\n:::\n', [node('/children/0/children/0'), value]])
    expect(write(documentOf(div(blank(), paragraph(text('a\n\nb'), { type: 'link', href: 'u', children: [text('w...')] })))))
      .toEqual([':::\n\n\na\n\nb[w\\...](u)\n:::\n', [lost, value]])
  })

  it('reports the text with the blank line in front of other content where such paragraphs stand on both sides', () => {
    const value = field('/children/0/children/1/children/0/value')
    const linked = paragraph(text('a\n\nb'), { type: 'link', href: 'u', children: [text('w...')] })
    expect(write(documentOf(quote(blank(), linked, paragraph(text(''))))))
      .toEqual(['>\n>\n> a\n>\n> b[w\\...](u)\n', [lost, value, node('/children/0/children/2/children/0')]])
    expect(write(documentOf(quote(blank(), paragraph(text('a\n\n'), text('--b')), blank()))))
      .toEqual(['>\n>\n> a\n>\n> -\\-b\n>\n>\n', [lost, value, node('/children/0/children/2/children/0')]])
  })

  it('escapes a text that would open a block behind the text with the blank line', () => {
    const reports = [lost, field('/children/0/children/1/children/0/value')]
    for (const [value, written] of [['- hi', '\\- hi'], ['# h', '\\# h'], ['1. x', '1\\. x']] as const) {
      expect(write(documentOf(quote(blank(), paragraph(text('a\n\n'), text(value))))))
        .toEqual([`>\n>\n> a\n>\n> ${written}\n`, reports])
    }
    expect(write(documentOf(quote(blank(), paragraph(text('a\n\n'), text('# h'), { type: 'strong', children: [text('x')] })))))
      .toEqual(['>\n>\n> a\n>\n> \\# h{*x*}\n', reports])
  })

  it('reports a text whose line feed makes a blank line with the soft break behind it', () => {
    const split = paragraph(text('a\n'), softBreak, text('b'))
    expect(write(documentOf(quote(paragraph(text('')), blank(), split, paragraph(text('k')))))[1])
      .toEqual([lost, node('/children/0/children/1/children/0'), field('/children/0/children/2/children/0/value')])
  })

  it('reports a paragraph of blank lines in a list below other losses', () => {
    const item = (...children: Block[]): Extract<Block, { type: 'list' }>['children'][number] => ({ type: 'list_item', children })
    const list: Block = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
      children: [item(paragraph(text('k'), softBreak), paragraph(text(''))), item(paragraph(text('b')))] }
    const [source, reports] = write(documentOf(quote({ type: 'div', children: [blank()] }, paragraph(text('\r')), paragraph(text('w')), list)))
    expect(source).toContain('> w\n>\n> - k\n>\n> - b\n')
    expect(reports).toEqual([node('/children/0/children/0/children/0/children/0'), field('/children/0/children/1/children/0/value'),
      node('/children/0/children/3/children/0/children/0/children/1'), node('/children/0/children/3/children/0/children/1')])
  })

  it('reports no text of a split paragraph beside one whose line feed is no blank line', () => {
    const split = paragraph(text('a'), softBreak, softBreak, text('b'))
    expect(write(documentOf(quote(blank(), blank(), split, paragraph(text('k\nl'), { type: 'code', value: 'x' }))))[1])
      .toEqual([lost, node('/children/0/children/1/children/0'), node('/children/0/children/2/children/2'),
        field('/children/0/children/3/children/0/value')])
  })
})
