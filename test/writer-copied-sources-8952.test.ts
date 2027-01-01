import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const link = (href: string): Inline => ({ type: 'link', href, children: [text('OK')] })
const wiki = (...children: Inline[]): Inline => ({ type: 'inline_extension', name: 'wiki', children })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const bob: Inline = { type: 'mention', kind: 'user', target: 'bob' }
const sourced = (body: string): Inline => ({
  type: 'inline_extension', name: 'a.b', version: '1', children: [], fallback: [text('q')],
  source: { form: 'inline', name: 'wiki', body },
})
const cited = (raw: string): Inline => ({ type: 'citation_group', raw, children: [{ type: 'citation', key: 'j', namespace: 'citation' }] })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 2, children })
const split = text('a\n\nb')
const tree = (...children: Block[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children,
  extensions: usedExtensions([{ name: 'a.b', version: '1', required: false, slots: [] }], children),
})

/** The source, and the path of each loss without its `children` steps. A path to a field ends in its name. */
function write(...blocks: Block[]): [source: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree(...blocks))
  return [source, diagnostics.map(({ code, path = '' }) => {
    expect(code).toBe(/\/(?:value|target)$/u.test(path) ? 'field-unspellable' : 'structure-unspellable')
    return path.replaceAll('/children', '')
  })]
}

type Row = [name: string, blocks: Block[], source: string, losses: string[]]

describe('C2-W-117: a copied source takes no backslash (carve#8952)', () => {
  it.each<Row>([
    ['a link behind the copy (CC-9527)', [paragraph(split, text(' '), sourced('[OK](ka)'), text(' [OK](ka)'))],
      'a\n\nb :wiki[[OK](ka)] \\[OK](ka)\n', ['/0/0/value']],
    ['strong', [paragraph(split, text(' '), sourced('*m*'), text(' *m*'))], 'a\n\nb :wiki[*m*] \\*m*\n', ['/0/0/value']],
    ['a mention', [paragraph(split, text(' '), sourced('@bob'), text(' @bob'))], 'a\n\nb :wiki[@bob] \\@bob\n', ['/0/0/value']],
    ['a code span in front of the copy', [paragraph(split, text(' and `c`'), sourced('`c`'))],
      'a\n\nb and \\`c\\`:wiki[`c`]\n', ['/0/0/value']],
    ['two copies', [paragraph(split, text(' '), sourced('[OK](ka)'), sourced('[OK](ka)'), text(' [OK](ka)'))],
      'a\n\nb :wiki[[OK](ka)]:wiki[[OK](ka)] \\[OK](ka)\n', ['/0/0/value']],
    ['a text between two copies', [paragraph(split, text(' '), sourced('[OK](ka)'), text(' [OK](ka) '), sourced('[OK](ka)'))],
      'a\n\nb :wiki[[OK](ka)] \\[OK](ka) :wiki[[OK](ka)]\n', ['/0/0/value']],
    ['a core extension with the same content',
      [paragraph(split, text(' '), wiki(link('ka')), text(' '), sourced('[OK](ka)'), text(' [OK](ka)'))],
      'a\n\nb :wiki[[OK](ka)] :wiki[[OK](ka)] \\[OK](ka)\n', ['/0/0/value']],
    ['a copy over two lines of a quote', [quote(paragraph(split, text(' '), sourced('m\n*k*'), text(' *k*')))],
      '> a\n>\n> b :wiki[m\n> *k*] \\*k*\n', ['/0/0/0/value']],
    ['a lost copy in front', [paragraph(text('x'), sourced('[OK](ka)')), paragraph(split, text(' '), sourced('[OK](ka)'), text(' [OK](ka)'))],
      'xq\n\na\n\nb :wiki[[OK](ka)] \\[OK](ka)\n', ['/0/1', '/1/0/value']],
    ['a citation behind an equal link (CC-9531)',
      [paragraph(text('a\n\nb [OK](ka) '), link('ka'), cited('[@k, [OK](ka)]'), text(' z'))],
      'a\n\nb \\[OK](ka) [OK](ka)[@k, [OK](ka)] z\n', ['/0/0/value', '/0/2']],
    ['a citation in front of the text', [paragraph(split, text(' '), cited('[@k, *m*]'), text(' *m*'))],
      'a\n\nb [@k, *m*] \\*m*\n', ['/0/0/value', '/0/2']],
  ])('escapes the text beside %s', (_, blocks, source, losses) => {
    expect(write(...blocks)).toEqual([source, losses])
  })
})

describe('C2-W-117: a lost source is no copy (carve#8952)', () => {
  const refused = (fallback: Inline[], body = '[OK](ka)'): Inline => ({ ...sourced(body), fallback }) as Inline

  it.each([['a mark', '!'], ['nothing', '']])('escapes the text that spells it behind a fallback of %s', (_, mark) => {
    const fallback = mark === '' ? [] : [text(mark)]
    expect(write(paragraph(text('a\n\nx'), refused(fallback), text(' :wiki[[OK](ka)]')))).toEqual([
      `a\n\nx${mark} \\:wiki[[OK\\](ka)]\n`, ['/0/0/value', '/0/1'],
    ])
  })

  it.each<Row>([
    ['an equal one', [paragraph(text('a\n\nx'), refused([text('!')]), text(' '), refused([text('!')]))],
      'a\n\nx! :wiki[[OK](ka)]\n', ['/0/0/value', '/0/1']],
    ['an equal one, both without a fallback', [paragraph(text('a\n\nx'), refused([]), text(' '), refused([]))],
      'a\n\nx :wiki[[OK](ka)]\n', ['/0/0/value', '/0/1']],
    ['a text that spells it and an equal one',
      [paragraph(text('a\n\nx'), refused([text('!')]), text(' :wiki[[OK](ka)] '), refused([text('!')]))],
      'a\n\nx! \\:wiki[[OK\\](ka)] :wiki[[OK](ka)]\n', ['/0/0/value', '/0/1']],
    ['a core extension', [paragraph(text('a\n\nx'), refused([text('!')]), text(' '), wiki(link('ka')), text(' [OK](ka)'))],
      'a\n\nx! :wiki[[OK](ka)] \\[OK](ka)\n', ['/0/0/value', '/0/1']],
    ['one in strong', [paragraph(text('a\n\nx'), refused([], 'ab'), strong(refused([], 'ab')))],
      'a\n\nx{*:wiki[ab]*}\n', ['/0/0/value', '/0/1']],
    ['one in the next paragraph', [paragraph(text('a\n\nx'), refused([], 'ab')), paragraph(refused([], 'ab'))],
      'a\n\nx\n\n:wiki[ab]\n', ['/0/0/value', '/0/1']],
    ['one behind a backslash', [paragraph(text('a\n\nx'), refused([text('\\')], 'ab'), text(' '), refused([], 'ab'))],
      'a\n\nx\\\\ :wiki[ab]\n', ['/0/0/value', '/0/1']],
    ['one with another fallback', [paragraph(split, refused([text('!')], 'ab'), refused([text('q')], 'ab'), bob)],
      'a\n\nb!:wiki[ab]@bob\n', ['/0/0/value', '/0/1']],
  ])('is named in front of %s', (_, blocks, source, losses) => {
    expect(write(...blocks)).toEqual([source, losses])
  })

  it.each([
    ['a link', link('ka'), '[OK](ka)', ')'], ['strong', strong(text('s')), '*s*', '*'],
    ['an extension', wiki(text('u')), ':wiki[u]', ']'],
  ])('is not taken for one behind %s that ends in the mark of its fallback', (_, node, spelled, mark) => {
    expect(write(paragraph(split, text(' '), node, refused([text(mark)], '*m*'), text(' *m* '))))
      .toEqual([`a\n\nb ${spelled}:wiki[*m*] \\*m*\n`, ['/0/0/value']])
  })

  it('is found in a line block that writes no comment', () => {
    const line = (...children: Inline[]): Block => ({ type: 'line_block', children: [{ type: 'line', children }] })
    const comment: Inline = { type: 'comment', form: 'line', value: 'n' }
    expect(write(line(comment, text('b '), refused([text('!')], '*m*'), refused([text('k')], 'a]b'), text(' *m*')))).toEqual([
      '::: |\nb :wiki[*m*]k \\*m*\n:::\n', ['/0/0/0', '/0/0/3'],
    ])
    expect(write(line(comment, text('a\n\nx'), refused([text('!')]), text(' '), refused([text('!')])))[1])
      .toEqual(['/0/0/0', '/0/0/1/value', '/0/0/2'])
  })

  it.each([
    ['an empty paragraph', paragraph()], ['a refused extension without a fallback', paragraph(refused([], 'a]b'))],
  ])('is found in an item that starts with %s', (_, first) => {
    const { diagnostics } = writeWithDiagnostics(tree({
      type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', children: [first, paragraph(text('a\n\nx'), refused([text('!')]), text(' '), refused([text('!')]))] }],
    }))
    const paths = diagnostics.map(({ path }) => path)
    expect(paths).toContain('/children/0/children/0/children/1/children/1')
    expect(paths).not.toContain('/children/0/children/0/children/1/children/3')
  })

  it('keeps the link of its fallback where the same node also stands with its source', () => {
    const node = refused([link('ka')], 'hello')
    expect(write(paragraph(text('x'), node, text(' '), node))[0]).toBe('x[OK](ka) :wiki[hello]\n')
  })
})

describe('C2-W-117: the reports beside a text over a blank line (carve#8952)', () => {
  it.each<Row>([
    ['the lost one of two extensions (CC-9525)',
      [paragraph(wiki(text('m\n\nn'), link('ka')), sourced('[OK](zz)'), wiki(text('m'), link('kb')), sourced('[OK](zz)'))],
      ':wiki[m\n\nn[OK](ka)]:wiki[[OK](zz)]:wiki[m[OK](kb)]:wiki[[OK](zz)]\n', ['/0/0', '/0/0/0/value']],
    ['a text alone', [paragraph(split)], 'a\n\nb\n', ['/0/0/value']],
    ['a text in the only extension', [paragraph(wiki(split))], ':wiki[a\n\nb]\n', ['/0/0', '/0/0/0/value']],
    ['a text in a quote', [quote(paragraph(sourced('ab'), strong(split)))], '> :wiki[ab]*a\n>\n> b*\n', ['/0/0/1', '/0/0/1/0/value']],
    ['two texts around a link', [paragraph(split, link('ka'), split)], 'a\n\nb[OK](ka)a\n\nb\n', ['/0/0/value', '/0/2/value']],
    ['a mention that reads back', [paragraph(split, text(' '), bob)], 'a\n\nb @bob\n', ['/0/0/value']],
    ['a mention that a letter takes', [paragraph(split, bob)], 'a\n\nb@bob\n', ['/0/0/value', '/0/1']],
    ['the outer one of two equal extensions', [paragraph(split, wiki(wiki(text(' x '))))], 'a\n\nb:wiki[:wiki[ x ]]\n',
      ['/0/0/value', '/0/1']],
    ['the second one of joined code spans', [paragraph(split, { type: 'code', value: 'c' }, { type: 'code', value: 'd' })],
      'a\n\nb`cd`\n', ['/0/0/value', '/0/2']],
    ['a mention that takes the text behind it', [paragraph(split, text(' '), bob, text('c'))], 'a\n\nb @bobc\n',
      ['/0/0/value', '/0/2/target']],
    ['a mention that a letter takes in front of the text', [heading(bob, { ...bob }, split)], '== @bob@boba\n\n   b\n',
      ['/0/1', '/0/2/value']],
    ['a heading that a blank line starts', [heading(text('\n\nb'))], '== b\n', ['/0/0/value']],
    ['a heading that keeps its start', [heading(split)], '== a\n\n   b\n', ['/0/0/value']],
  ])('names only the losses of %s', (_, blocks, source, losses) => {
    expect(write(...blocks)).toEqual([source, losses])
  })

  it('names the kind of a mention that reads back as another one', () => {
    const { diagnostics } = writeWithDiagnostics(tree(paragraph(split, text(' '), { type: 'mention', kind: 'group', target: 'bob' })))
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value', '/children/0/children/2/kind'])
  })

  it('names no node that reads back without its empty class', () => {
    const node = { ...strong(text('s')), attrs: { classes: [''] } } as Inline
    expect(write(paragraph(split, text(' '), node, text(' z')))).toEqual(['a\n\nb *s*{class=""} z\n', ['/0/0/value']])
  })

  it.each<[name: string, node: Inline]>([
    ['code', { type: 'code', value: '' }], ['math', { type: 'math', display: false, value: '' }],
    ['raw', { type: 'raw_inline', format: 'html', value: '' }], ['a line break', { type: 'soft_break' }],
    ['a span', { type: 'span', children: [text('')] }], ['strong', strong()], ['a link', { type: 'link', href: 'a b', children: [] }],
  ])('names the same loss of %s as beside a text without a blank line', (_, node) => {
    const lossesBeside = (value: string): string[] => write(paragraph(text(value), node))[1]
    expect(lossesBeside('a b ')).toEqual(['/0/1'])
    expect(lossesBeside('a\n\nb ')).toEqual(['/0/0/value', '/0/1'])
  })

  it.each<[name: string, node: Inline, losses: string[]]>([
    ['a line break that ends a mark', strong(text('s'), { type: 'soft_break' }), []],
    ['a link around an empty mark', { type: 'link', href: 'ka', children: [strong(text(''))] }, ['/0/2/0']],
  ])('names no %s', (_, node, losses) => {
    expect(write(paragraph(split, text(' '), node, text(' z')))[1]).toEqual(['/0/0/value', ...losses])
    expect(write(paragraph(split, text(' '), node))[1]).toEqual(['/0/0/value', ...losses])
  })

  it('names a line break that ends the block in front of an empty text', () => {
    expect(write(paragraph(split, text(' '), { type: 'soft_break' }, text('')))[1]).toEqual(['/0/0/value', '/0/2', '/0/3'])
  })

  it('names a mention that is lost with its attributes', () => {
    const { diagnostics } = writeWithDiagnostics(tree(paragraph(split, { ...bob, attrs: { classes: ['x'] } } as Inline)))
    expect(diagnostics.map(({ path }) => path)).toEqual([
      '/children/0/children/0/value', '/children/0/children/1', '/children/0/children/1/attrs',
    ])
  })

  it('names a mention that is lost with one of its fields', () => {
    const { diagnostics } = writeWithDiagnostics(tree(paragraph(split, text(' '), { type: 'mention', kind: 'group', target: 'a b' })))
    expect(diagnostics.map(({ path }) => path)).toEqual([
      '/children/0/children/0/value', '/children/0/children/2', '/children/0/children/2/kind',
    ])
  })

  it('names a reference whose destination another one takes', () => {
    const reference = (href: string): Inline => ({
      type: 'link', href, key: 'x', namespace: 'link', refForm: 'full', children: [text('OK')],
    })
    const definition = parse('[x]: u1\n').children[0]
    if (definition?.type !== 'link_reference_definition') throw new Error('no definition')
    const { diagnostics } = writeWithDiagnostics({
      ...tree(), children: [paragraph(split, text(' '), reference('u1'), text(' '), reference('u2')), definition],
    })
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value', '/children/0/children/4'])
  })

  it('names no reference whose destination the definition gives', () => {
    const { children } = parse('[OK][x]\n\n[x]: url\n')
    const [block] = children
    if (block?.type !== 'paragraph') throw new Error('no paragraph')
    block.children.unshift(split, text(' '))
    const { source, diagnostics } = writeWithDiagnostics({ ...tree(), children })
    expect(source).toBe('a\n\nb [OK][x]\n\n[x]: url\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value'])
  })

  it('names the text beside a node that stands twice in the tree', () => {
    const shared = strong(text('m'))
    const [source, losses] = write(paragraph(split, text(' '), shared, text(' '), shared))
    expect(source).toBe('a\n\nb *m* *m*\n')
    expect(losses).toContain('/0/0/value')
  })

  it('names no text of a data cell that spells a blank line', () => {
    const table = '{table}\n```csv\nA,B\n1,"a\n\nb"\n```\n'
    const [block] = parse(table).children
    if (block?.type !== 'table') throw new Error('no table')
    expect(write(paragraph(split), block)).toEqual([`a\n\nb\n\n${table}`, ['/0/0/value']])
  })
})

describe('the cost of copied sources beside a loss', () => {
  const build = (count: number): DocumentNode => tree(...Array.from({ length: count }, () =>
    paragraph(split, text(' '), sourced('[OK](ka)'), text(' [OK](ka) '), bob, cited('[@k, *m*]'))))

  it.each([
    ['nodes', '*m* '], ['open braces', '{'], ['open targets', ']('], ['names', ':a'],
  ])('grows with one source of many %s', (_, unit) => {
    const [small, large] = [60, 480].map((count) => tree(paragraph(split, text(' '), sourced(unit.repeat(count)), text(' *m*'))))
    expect(linearityExcess(() => writeWithDiagnostics(small!), () => writeWithDiagnostics(large!), 8)).toBeLessThan(LINEARITY_LIMIT)
  }, 120_000)

  it('grows with the tree', () => {
    const [small, large] = [build(20), build(160)]
    expect(linearityExcess(() => writeWithDiagnostics(small), () => writeWithDiagnostics(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  }, 120_000)
})
