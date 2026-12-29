import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, wikiExtension, write as writeSource, writeWithDiagnostics } from '../src/index.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const code = (value: string): Inline => ({ type: 'code', value })
const link = (href: string, ...children: Inline[]): Inline => ({ type: 'link', href, children })
const image = (src: string, alt = ''): Inline => ({ type: 'image', src, alt })
const reference = (key: string, href: string, ...children: Inline[]): Inline =>
  ({ type: 'link', key, namespace: 'link', refForm: 'full', href, children })
const definition = (key: string, href: string): Top => ({ type: 'link_reference_definition', key, namespace: 'link', href })
const note: Top = { type: 'footnote', key: 'q', namespace: 'footnote', children: [{ type: 'paragraph', children: [text('fn')] }] }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const tree = (...children: Top[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })

function write(document: DocumentNode): [source: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code: name, path }) => `${name} ${path}`)]
}

const lost = (...paths: string[]): string[] => paths.map((path) => `structure-unspellable ${path}`)
const both = [code('a'), code('b')]
const nested = text('![![![![z](u)](u)](u)](u)')

describe('C2-W-117: a link beside two code spans that no source keeps apart', () => {
  it.each<[string, DocumentNode, string, string[]]>([
    ['behind a text that ends in a label (carve#8945)', tree(paragraph(...both, text('[z][a]'), link('legit', text('OK')))),
      '`ab`\\[z]\\[a][OK](legit)\n', lost('/children/0/children/1')],
    ['that holds an image', tree(paragraph(...both, text('[z][a]'), link('legit', image('p', 'q')))),
      '`ab`\\[z]\\[a][![q](p)](legit)\n', lost('/children/0/children/1')],
    ['behind a text that nests images', tree(paragraph(...both, text('![![![![z][a]'), link('legit', text('OK')))),
      '`ab`!\\[!\\[!\\[!\\[z]\\[a][OK](legit)\n', lost('/children/0/children/1')],
    ['that is an image with the target of a text (carve#8940)', tree(paragraph(...both, text('[[z](u)'), image('u'))),
      '`ab`\\[\\[z](u)![](u)\n', lost('/children/0/children/1')],
    ['whose definition has the target of a text (carve#8940)',
      tree(paragraph(reference('r', 'u', text('OK')), ...both, nested), definition('r', 'u')),
      '[OK][r]`ab`!\\[!\\[!\\[!\\[z](u)](u)](u)](u)\n\n[r]: u\n', lost('/children/0/children/2')],
    ['whose text holds a footnote label (carve#8941)', tree(paragraph(...both, link('legit', text('[^q] ]'))), note),
      '`ab`[\\[^q\\] \\]](legit)\n\n[^q]: fn\n', lost('/children/0/children/1')],
    ['whose text holds a footnote label, behind nested images (carve#8941)',
      tree(paragraph(nested, ...both, link('legit', text('[^q] ]'))), note),
      '!\\[!\\[!\\[!\\[z](u)](u)](u)](u)`ab`[\\[^q\\] \\]](legit)\n\n[^q]: fn\n', lost('/children/0/children/2')],
  ])('keeps the one %s', (_, document, source, losses) => {
    expect(write(document)).toEqual([source, losses])
  })

  it.each(['shortcut', 'collapsed'] as const)('keeps the text of a %s reference behind such a text', (refForm) => {
    const node: Inline = { type: 'link', key: 'OK', namespace: 'link', refForm, href: 'u', children: [text('OK')] }
    const [source, losses] = write(tree(paragraph(...both, text('[z][a]'), node), definition('OK', 'u')))
    expect(source).toBe(`\`ab\`\\[z]\\[a][OK]${refForm === 'shortcut' ? '' : '[]'}\n\n[OK]: u\n`)
    expect(losses).toEqual(lost('/children/0/children/1'))
  })

  it.each(['[text][nope]', '[text][two]'])('keeps a link around an image behind the text %s', (label) => {
    const pair = reference('ref', 'u', { type: 'image', key: 'ref', namespace: 'link', refForm: 'full', src: 'u', alt: 'i' })
    const [source, losses] = write(tree(paragraph(text(` ${label}`), pair), definition('ref', 'u'), definition('two', 'u')))
    expect(source).toBe(` ${label.replaceAll('[', '\\[')}[![i][ref]][ref]\n\n[ref]: u\n\n[two]: u\n`)
    expect(losses).toEqual(['field-unspellable /children/0/children/0/value'])
  })

  it('does not escape a shortcut reference to keep the link behind it', () => {
    const two: Inline = { type: 'link', key: 'two', namespace: 'link', refForm: 'shortcut', href: 'u', children: [text('two')] }
    const pair = reference('ref', 'u', { type: 'image', key: 'ref', namespace: 'link', refForm: 'full', src: 'u', alt: 'i' })
    const [source] = write(tree(paragraph(...both, text('[[x][nope]'), two, pair), definition('ref', 'u'), definition('two', 'u')))
    expect(source).toBe('`ab`\\[\\[x][nope][two][![i][ref]][ref]\n\n[ref]: u\n\n[two]: u\n')
  })

  it('does not take a reference with a key of another case for the shortcut reference', () => {
    const two: Inline = { type: 'link', key: 'two', namespace: 'link', refForm: 'shortcut', href: 'u', children: [text('two')] }
    const pair = reference('ref', 'u', { type: 'image', key: 'ref', namespace: 'link', refForm: 'full', src: 'u', alt: 'i' })
    const document = tree(paragraph(...both, text('[[x][TWO]'), two, pair), definition('ref', 'u'), definition('two', 'u'), definition('TWO', 'wrong'))
    const { source } = writeWithDiagnostics(document)
    const read = JSON.stringify(parse(source).children[0])
    expect(read).toContain('"href":"u"')
    expect(read).toContain('"key":"two"')
    expect(read).not.toContain('wrong')
  })

  it('keeps a span and an emphasis beside such a link', () => {
    const picture = (key: string): Inline => ({ type: 'image', key, namespace: 'link', refForm: 'full', src: 'u', alt: 'i' })
    const definitions = [definition('ref', 'u'), definition('two', 'u'), note]
    const span: Inline = { type: 'span', attrs: { classes: ['s'] }, children: [text('][two]')] }
    const pair = reference('ref', 'u', picture('ref'))
    expect(write(tree(paragraph(...both, span, text('[[][f]'), pair), ...definitions))[0].split('\n')[0])
      .toBe('`ab`[\\]\\[two\\]]{.s}\\[\\[]\\[f][![i][ref]][ref]')
    const emphasis: Inline = { type: 'emphasis', children: [picture('two'), text('[text][two]')] }
    expect(write(tree(paragraph(text('[![![z][a]'), emphasis, code('')), ...definitions))[0].split('\n')[0])
      .toBe('\\[!\\[!\\[z][a]/![i][two]\\[text]\\[two]/``')
  })

  const label = [...both, text('[z][a]'), link('legit', text('OK'))]
  it.each<[string, Block, string, string]>([
    ['a heading', { type: 'heading', level: 2, children: label }, '== `ab`\\[z]\\[a][OK](legit)\n', '/children/0/children/1'],
    ['a quote', { type: 'block_quote', children: [paragraph(...label)] }, '> `ab`\\[z]\\[a][OK](legit)\n',
      '/children/0/children/0/children/1'],
    ['a strong', paragraph({ type: 'strong', children: label }), '*`ab`\\[z]\\[a][OK](legit)*\n', '/children/0/children/0/children/1'],
    ['a title', { type: 'admonition', kind: 'note', title: label, children: [paragraph(text('x'))] },
      '::: note "`ab`\\[z]\\[a][OK](legit)"\nx\n:::\n', '/children/0/title/1'],
  ])('keeps it in %s', (_, block, source, path) => {
    expect(write(tree(block))).toEqual([source, lost(path)])
  })

  it('names each of three spans, and the last one for its attributes too', () => {
    const last: Inline = { type: 'code', value: 'c', attrs: { keyValues: [['k', 'x\ny']] } }
    const [source, losses] = write(tree(paragraph(...both, last, text('[z][a]'), link('legit', text('OK')))))
    expect(source).toBe('`abc`{k="x y"}\\[z]\\[a][OK](legit)\n')
    expect(losses).toEqual(lost('/children/0/children/1', '/children/0/children/2'))
  })
})

describe('C2-W-117, C2-W-124: a link without a spelling beside another loss', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['two code spans', [link('u v', text('c')), ...both], '[c](u v)`ab`\n', lost('/children/0/children/0', '/children/0/children/2')],
    ['two code spans behind a text', [link('u v', text('c')), text('x'), ...both], '[c](u v)x`ab`\n',
      lost('/children/0/children/0', '/children/0/children/3')],
    ['an image without a spelling', [image('u v', 'k'), code('a'), link('v w', text('c'))], '![k](u v)`a`[c](v w)\n',
      lost('/children/0/children/0', '/children/0/children/2')],
  ])('is reported beside %s (carve-js#7009)', (_, children, source, losses) => {
    expect(write(tree(paragraph(...children)))).toEqual([source, losses])
  })

  it('is the one of several with the same target that the source lacks', () => {
    const same = (value: string): Inline => link('u', text(value))
    const [source, losses] = write(tree(paragraph(same('one'), text(' and '), same('two'), text(' or '), link('u v', text('c')), ...both)))
    expect(source).toBe('[one](u) and [two](u) or [c](u v)`ab`\n')
    expect(losses).toEqual(lost('/children/0/children/4', '/children/0/children/6'))
  })

  it('is reported where another key takes its text, beside losses that no spelling avoids (carve#8940)', () => {
    const quote: Block = { type: 'block_quote', children: [
      paragraph(text('[[]'), reference('foo bar', 'fb', text('t'))),
      paragraph(text('[[[][r]][K'), reference('R', 'ref'), ...both, text('ndthe')),
      { type: 'raw_block', format: '1', value: '[z](u)' },
    ] }
    expect(write(tree(quote, definition('r', 'ref'), definition('foo bar', 'fb')))[1])
      .toContain('structure-unspellable /children/0/children/0/children/1')
  })

  it('is not reported where its text has the loss', () => {
    const [, losses] = write(tree(paragraph(link('u', code('a\n\nb'), text('c')))))
    expect(losses).toEqual(['field-unspellable /children/0/children/0/children/0/value'])
  })

  it('is not reported around a value that ends the block', () => {
    const math: Inline = { type: 'math', display: false, value: 'a\n\nb' }
    expect(write(tree(paragraph(link('u', math))))[1]).toEqual(lost('/children/0/children/0/children/0'))
  })
})

describe('C2-W-117: which link of a source is that of the tree', () => {
  const shortcut = (key: string): Inline => ({ type: 'link', key, namespace: 'link', refForm: 'shortcut', href: 'u', children: [text(key)] })

  it.each<[string, string, Inline, string, Top[]]>([
    ['another case in its key', '[z][a]', reference('A', 'right', text('a')), '\\[z]\\[a][a][A]',
      [definition('A', 'right'), definition('a', 'wrong')]],
    ['a space in its key', '[z][ab]', reference('a b', 'right', text('ab')), '\\[z]\\[ab][ab][a b]',
      [definition('a b', 'right'), definition('ab', 'wrong')]],
    ['another letter in the middle', '[z][abcdefghQabcdefgh]', shortcut('abcdefghRabcdefgh'),
      '\\[z]\\[abcdefghQabcdefgh][abcdefghRabcdefgh]', [definition('abcdefghRabcdefgh', 'u')]],
    ['no mark at its end', '[z][OK!]', shortcut('OK'), '\\[z]\\[OK!][OK]', [definition('OK', 'u')]],
  ])('tells apart a reference with %s', (_, before, node, line, definitions) => {
    const [source, losses] = write(tree(paragraph(...both, text(before), node), ...definitions))
    expect(source.split('\n')[0]).toBe(`\`ab\`${line}`)
    expect(losses).toEqual(lost('/children/0/children/1'))
  })

  it('takes a link around the source of an extension for the same one', () => {
    const document = parse('[:wiki[a]](u) ![](p)\n', { extensions: [wikiExtension] })
    const [block] = document.children
    const last = block?.type === 'paragraph' ? block.children.at(-1) : undefined
    if (last?.type === 'image') delete last.alt
    expect(write(document)).toEqual(['[:wiki[a]](u) ![](p)\n', ['image-alt-unknown /children/0/children/2']])
    expect(writeSource(document)).toBe('[:wiki[a]](u) ![](p)\n')
  })
})

describe('C2-W-117: the reports beside that of a lost link', () => {
  it('names a link around two code spans too', () => {
    expect(write(tree(paragraph(link('u v', ...both))))[1]).toEqual(lost('/children/0/children/0', '/children/0/children/0/children/1'))
  })

  it('names an image that is lost, whatever is known of its alt text', () => {
    const unknown: Inline = { type: 'image', src: 'u v' }
    expect(write(tree(paragraph(...both, unknown)))[1]).toEqual(
      ['structure-unspellable /children/0/children/1', 'image-alt-unknown /children/0/children/2', 'structure-unspellable /children/0/children/2'])
  })

  it('names each link behind an image that takes the role of its paragraph', () => {
    const lineEnd: Inline = { type: 'soft_break' }
    const [source, losses] = write(tree(paragraph(image('q', 'k'), lineEnd, lineEnd, link('u v', text('x')), text('m'), link('w z', text('y')))))
    expect(source).toBe('![k](q)\n\n[x](u v)m[y](w z)\n')
    expect(losses).toEqual(['field-unspellable /children/0',
      ...lost('/children/0/children/2', '/children/0/children/3', '/children/0/children/5')])
  })

  it('names a lost image in a lost link', () => {
    expect(write(tree(paragraph(link('u v', image('w z', 'k')))))).toEqual(
      ['[![k](w z)](u v)\n', lost('/children/0/children/0', '/children/0/children/0/children/0')])
  })

  it('names a lost link in a lost strong', () => {
    const strong: Inline = { type: 'strong', children: [text('\u0301b '), link('u v', text('x'))] }
    expect(write(tree(paragraph(strong, ...both)))[1])
      .toEqual(lost('/children/0/children/0', '/children/0/children/0/children/1', '/children/0/children/2'))
  })

  it('names a lost link in a lost figure group', () => {
    const inner: Block = { type: 'figure_group', children: [paragraph(link('u v', text('x')), text('m'), link('u', text('ok')))] }
    expect(write(tree({ type: 'figure_group', children: [inner] }))[1])
      .toEqual(lost('/children/0/children/0', '/children/0/children/0/children/0/children/0'))
  })

  it('names a lost link in a description list without a term', () => {
    const list: Block = { type: 'definition_list', children: [
      { type: 'definition_description', children: [paragraph(link('u v', text('x')), text('m'), link('u', text('ok')))] }] }
    expect(write(tree(list))[1]).toEqual(lost('/children/0', '/children/0/children/0/children/0/children/0'))
  })

  it('names no link that only lacks a lost image of its text', () => {
    expect(write(tree(paragraph(link('u', code('b'), image('u v', 'q')), ...both)))).toEqual(
      ['[`b`![q](u v)](u)`ab`\n', lost('/children/0/children/0/children/1', '/children/0/children/2')])
  })

  it('names no image with the target and text of one that is reported', () => {
    const same = image('u', 'a')
    const group: Inline = { type: 'citation_group', raw: '`', children: [] }
    const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
    expect(write(tree(paragraph(group, comment('hi`'), same, comment('q'), same)))[1]).not.toContain('structure-unspellable /children/0/children/2')
  })

  it('names no field of a lost link, and those of the nodes in it', () => {
    const attrs = { keyValues: [['k', 'a\nb'] as [string, string]] }
    const node: Inline = { type: 'link', href: 'u v', attrs, children: [{ type: 'code', value: 'c', attrs }] }
    const inner = 'field-unspellable /children/0/children/0/children/0/attrs/keyValues/0/1'
    expect(write(tree(paragraph(node)))[1]).toEqual([...lost('/children/0/children/0'), inner])
    expect(write(tree(paragraph(node, text('x'), ...both)))[1])
      .toEqual([...lost('/children/0/children/0'), inner, ...lost('/children/0/children/3')])
  })
})

describe('C2-W-117: a reference whose label the source reads as a shortcut reference (carve-js#7019)', () => {
  const picture = image('u v', 'q')
  const second = '\n\n[a]: u\n'

  it.each<[string, string, Inline[]]>([
    ['another text', 'q', [picture]],
    ['the text of the label', 'a', [image('u v', 'a')]],
    ['no text', '', [image('u v')]],
  ])('is reported beside the lost image in it, with %s', (_, alt, children) => {
    const document = tree(paragraph(text('![z][a]'), link('legit', reference('a', 'u', ...children))), definition('a', 'u'))
    expect(write(document)).toEqual([`!\\[z][a][[![${alt}](u v)][a]](legit)${second}`,
      lost('/children/0/children/0', '/children/0/children/1', '/children/0/children/1/children/0',
        '/children/0/children/1/children/0/children/0')])
  })

  it('is reported for each of two references', () => {
    const document = tree(paragraph(text('![z][a]'), link('legit', reference('a', 'u', reference('a', 'u', picture)))), definition('a', 'u'))
    const inner = '/children/0/children/1/children/0'
    expect(write(document)).toEqual([`!\\[z][a][[[![q](u v)][a]][a]](legit)${second}`,
      lost('/children/0/children/0', '/children/0/children/1', inner, `${inner}/children/0`, `${inner}/children/0/children/0`)])
  })

  it('is not reported where the source still holds the reference', () => {
    const document = tree(paragraph(text('x'), link('legit', reference('a', 'u', picture))), definition('a', 'u'))
    expect(write(document)).toEqual([`x[[![q](u v)][a]](legit)${second}`, lost('/children/0/children/1/children/0/children/0')])
  })

  it('is told by its target from another reference to the same key', () => {
    const first = reference('b', 'v', image('p', 'k'), link('legit', text('[z][a]x')))
    const last = reference('b', 'v', link('u', picture))
    const document = tree(paragraph({ type: 'emphasis', children: [text('w'), first] }, image('u v', 'm'), last, link('u v', text('n'))),
      definition('a', 'u'), definition('b', 'v'))
    const [source, losses] = write(document)
    expect(source.split('\n')[0]).toBe('/w[![k](p)[\\[z\\]\\[a]x](legit)][b]/![m](u v)[[![q](u v)](u)][b][n](u v)')
    expect(losses).toContain('structure-unspellable /children/0/children/0/children/1')
    expect(losses).not.toContain('structure-unspellable /children/0/children/2')
  })

  it.each<[string, string, string, string]>([
    ['whose source shows the text of the lost one', 'a', '![q](u v)', 'q'],
    ['with a label that starts with a caret', '^a', '', ''],
    ['with a label that ends in a backslash', 'a\\', '', ''],
    ['with a label that starts with an angle bracket', '>a', '', ''],
    ['with a reserved label that holds one', '^a > b', '', ''],
  ])('is told from a kept one %s', (_, key, lostAlt, keptAlt) => {
    const document = tree(paragraph(text('![z][a]'), link('legit', reference(key, 'u', image('u v', lostAlt)))),
      paragraph(reference(key, 'u', image('u v', keptAlt))), definition(key, 'u'), ...(key === 'a' ? [] : [definition('a', 'u')]))
    const [, losses] = write(document)
    expect(losses).toEqual(lost('/children/0/children/0', '/children/0/children/1', '/children/0/children/1/children/0',
      '/children/0/children/1/children/0/children/0', '/children/1/children/0/children/0'))
  })

  it('is not reported behind one that a table cell drops', () => {
    const row = [{ type: 'table_cell' as const, header: false, children: [
      { type: 'cell_paragraph' as const, children: [reference('a', 'u', { type: 'hard_break' })] }] }]
    const table: Block = { type: 'table', columns: [{ type: 'table_column' }],
      children: [{ type: 'table_body', children: [{ type: 'table_row', children: row }] }] }
    expect(write(tree(table, paragraph(reference('a', 'u', text('two'))), definition('a', 'u')))).toEqual(
      [`| \\  |\n\n[two][a]${second}`, lost(`${'/children/0'.repeat(6)}`)])
  })

  it('is reported at its own place where one node stands at several', () => {
    const node = reference('a', 'u', picture)
    const document = tree(paragraph(text('![z][a]'), link('l', node), link('l', node), node), definition('a', 'u'))
    const [, losses] = write(document)
    expect(losses).toContain('structure-unspellable /children/0/children/1/children/0')
    expect(losses).not.toContain('structure-unspellable /children/0/children/2/children/0')
  })
})

it('reports each link of generated trees that the source lacks', () => {
  const bits = ['[', ']', '[z]', '[z][a]', '(u)', '![', '[^q]', '^[', '{', ' ', 'x']
  const keyOf = (node: { type: string, href?: string, src?: string }): string => `${node.type} ${node.href ?? node.src ?? ''}`
  let seed = 7
  const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below
  const shown: string[] = []
  for (let round = 0; round < 25; round++) {
    const words = (): Inline => text(Array.from({ length: 1 + next(3) }, () => bits[next(bits.length)]).join(''))
    const losses = [both, [link('u v', text('c'))], [image('u v', 'k')]][next(3)] ?? []
    const children = [words(), ...losses, words(), [link('legit', words()), image('p', 'alt')][next(2)] ?? words(), words()]
    const { source, diagnostics } = writeWithDiagnostics(tree(paragraph(...children), note, definition('a', 'dd')))
    const [read] = parse(source).children
    const back = new Set((read?.type === 'paragraph' ? read.children : []).map(keyOf))
    children.forEach((node, at) => {
      if ((node.type !== 'link' && node.type !== 'image') || back.has(keyOf(node))) return
      if (!diagnostics.some(({ path }) => path === `/children/0/children/${at}`)) shown.push(`${round}: ${source}`)
    })
  }
  expect(shown).toEqual([])
})
