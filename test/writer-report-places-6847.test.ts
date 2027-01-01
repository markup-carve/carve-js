import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children: unknown[], more: Fields = {}): Fields => ({ type, children, ...more })
const text = (value: string): Fields => ({ type: 'text', value })
const paragraph = (...children: unknown[]): Fields => node('paragraph', children)

/** The source of a document of `children`, and what each report names. */
function written(...children: unknown[]): [source: string, losses: string[]] {
  const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)]
}

const definition = (key: string): Fields => ({ type: 'link_reference_definition', key, namespace: 'link', href: 'u' })

describe('two like references, of which one is lost', () => {
  const image = { type: 'image', src: 'u v', alt: '' }
  const reference = (): Fields => node('link', [image], { key: '@a', namespace: 'link', refForm: 'full' })

  it('C2-W-117: reports the one whose reserved key turns into text, not the one that the source holds', () => {
    const [source, losses] = written(
      paragraph(text('![z][a]'), node('link', [reference()], { href: 'legit' })), paragraph(reference()), definition('@a'), definition('a'))
    expect(source).toBe('!\\[z][a][[![](u v)][ \\@a]](legit)\n\n[![](u v)][ @a]\n\n[@a]: u\n\n[a]: u\n')
    expect(losses).toContain('structure /children/0/children/1/children/0')
    expect(losses).not.toContain('structure /children/1/children/0')
  })
})

describe('an empty text without a text beside it', () => {
  const [em, strong] = [(...children: unknown[]) => node('emphasis', children), (...children: unknown[]) => node('strong', children)]
  const [empty, soft, a, b] = [text(''), { type: 'soft_break' }, text('a'), text('b')]

  it.each([
    ['between two marks', paragraph(em(a), empty, strong(b)), '/a/*b*', ['structure /children/0/children/1']],
    ['between a code span and a mark', paragraph({ type: 'code', value: 'a' }, empty, em(b)), '`a`/b/', ['structure /children/0/children/1']],
    ['twice between two marks', paragraph(em(a), empty, text(''), strong(b)), '/a/*b*', ['structure /children/0/children/1']],
    ['between two marks in a mark', paragraph(em(strong(a), empty, strong(b))), '/*a*{*b*}/',
      ['structure /children/0/children/0/children/1']],
    ['between two marks in a mark beside another loss', paragraph(em(strong(a), empty, strong(b)), text('x'), strong(text('a\n\nb'))),
      '{/*a*{*b*}/}x{*a\n\nb*}',
      ['structure /children/0/children/0/children/1', 'structure /children/0/children/2', 'field /children/0/children/2/children/0/value']],
    ['behind the last mark', paragraph(em(a), empty), '/a/', ['structure /children/0/children/1']],
    ['in front of a break, where the language is lost', { ...paragraph(empty, soft, text('*b*')), lang: 'en' }, '{:en}\n\n\\*b*',
      ['field /children/0/lang', 'field /children/0/children/0/value', 'structure /children/0/children/1']],
  ])('C2-W-117: is reported %s', (_, block, source, losses) => {
    expect(written(block)).toEqual([`${source}\n`, losses])
  })

  it('C2-W-117: keeps the report of its value in front of the first node', () => {
    expect(written(paragraph(empty, strong(b)))).toEqual(['*b*\n', ['field /children/0/children/0/value']])
  })

  it('C2-A-161: is a part of the text beside it, also beside another loss', () => {
    const lost = { ...paragraph(a), lang: 'de', dir: 'rtl' }
    expect(written(paragraph(em(a), empty, b, text(''), strong(a)), lost)[1]).toEqual(['field /children/1/dir'])
    expect(written(paragraph(b, { type: 'ruby', pairs: [] }, empty))[1]).toEqual(['structure /children/0/children/1'])
  })
})

describe('a caption of two paragraphs', () => {
  const cell = { ...node('table_cell', [node('cell_paragraph', [text('a')])]), header: false }
  const comment = { type: 'comment', form: 'line', value: 'q' }
  const caption = node('caption', [
    paragraph(comment, text('c d')), { ...paragraph({ type: 'ruby', pairs: [] }, text('a\n\nb')), attrs: { classes: ['k'] } }])
  const table = (): Fields =>
    node('table', [node('table_body', [node('table_row', [cell])])], { columns: [{ type: 'table_column' }], caption })

  it('C2-W-117: has the same reports in a container as at the top level', () => {
    const inCaption = (losses: string[]): string[] => losses.filter((loss) => loss.includes('/caption'))
    const top = inCaption(written(table())[1])
    expect(top).toEqual([
      'structure /children/0/caption', 'structure /children/0/caption/children/0',
      'field /children/0/caption/children/0/children/0/value', 'structure /children/0/caption/children/1/children/0',
      'field /children/0/caption/children/1/children/1/value'])
    for (const type of ['div', 'block_quote']) {
      expect(inCaption(written(node(type, [table()]))[1])).toEqual(top.map((loss) => loss.replace(' ', ' /children/0')))
    }
  })
})

describe('an empty text at the end of a title', () => {
  const titled = (...title: unknown[]): Fields => node('admonition', [paragraph(text('a'))], { kind: 'tip', title })
  const [comment, empty] = [{ type: 'comment', form: 'line', value: 'b\\' }, text('')]

  it.each([
    ['one', [comment, empty], '"%% b\\ "'],
    ['two', [node('strong', [text('b')]), empty, text('')], '"*b*"'],
  ])('C2-W-117, C2-W-040: is reported, not the block: %s', (_, title, source) => {
    expect(written(titled(...title))).toEqual([`::: tip ${source}\na\n:::\n`, ['structure /children/0/title/1']])
  })

  it('C2-W-117: is reported in front of a paragraph that reads back as two', () => {
    const [, losses] = written(titled(comment, empty), paragraph(node('strong', [text('a\n\nb')])))
    expect(losses).toContain('structure /children/0/title/1')
    expect(losses).not.toContain('structure /children/0')
  })

  it('C2-W-117: is reported beside the end of a paragraph with two empty texts', () => {
    expect(written(paragraph(node('strong', [text('b')]), empty, text('')))[1]).toEqual(['structure /children/0/children/1'])
  })
})

describe('a link that only a source without another link holds', () => {
  const reference = (key: string, refForm: string, child: unknown): Fields => node('link', [child], { key, namespace: 'link', refForm })

  it('C2-W-117: stays in the source and has no report', () => {
    const image = { type: 'image', key: 'ref', namespace: 'link', refForm: 'full', alt: 'i' }
    const [source, losses] = written(
      paragraph({ type: 'code', value: 'a' }, { type: 'code', value: 'b' }, text('![[x][a b][^Q]'),
        reference('ab', 'shortcut', text('ab')), reference('ref', 'full', image)),
      definition('ref'), definition('ab'), node('footnote', [paragraph(text('n'))], { key: 'q', namespace: 'footnote' }))
    expect(source.split('\n')[0]).toBe('`ab`!\\[[x][a b][^Q]\\[ab][![i][ref]][ref]')
    expect(losses).toEqual([
      'structure /children/0/children/1', 'field /children/0/children/2/value', 'field /children/0/children/3/key',
      'field /children/0/children/3/refForm'])
  })

  it('C2-W-117: is not taken where the link repair keeps both', () => {
    const [source, losses] = written(paragraph(text('[[x][TWO]'), reference('two', 'shortcut', text('two'))), definition('two'))
    expect(source).toBe('\\[\\[x]\\[TWO][two]\n\n[two]: u\n')
    expect(losses).toEqual([])
  })
})

describe('math over a fence line in a line block', () => {
  it.each(['c\n:::\nd', 'c\n%%%\nd'])('C2-W-124: is lost as a whole: %j', (value) => {
    const line = (...children: unknown[]): Fields => node('line_block', [node('line', children)])
    expect(written(line({ type: 'math', display: false, value }))[1]).toEqual(['structure /children/0/children/0/children/0'])
  })

  it('C2-W-124: loses its value only in a paragraph, where the source holds it', () => {
    expect(written(paragraph({ type: 'math', display: false, value: 'c\n:::\nd' }))[1]).toEqual(['field /children/0/children/0/value'])
  })
})

describe('an inline source in front of a text that reads as its attributes', () => {
  const extension = (more: Fields = {}): Fields => node('inline_extension', [], { name: 'x.y', version: '1', fallback: [], ...more })
  const source = { form: 'inline', name: 'foo', body: 'q' }

  it('C2-W-117: stays in the source beside another loss', () => {
    const content = [text('a '), extension(), extension({ source, attrs: { classes: ['a b'] } }), text(' '), extension({ source }), text('{:de}')]
    const document = { type: 'document', astVersion: '3.0', children: [paragraph(...content)],
      extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] } as unknown as DocumentNode
    const { source: written, diagnostics } = writeWithDiagnostics(document)
    expect(written).toBe('a :foo[q]{class="a b"} :foo[q]\\{:de}\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/1', '/children/0/children/2/attrs'])
  })
})

describe('a block that loses only blanks of its texts', () => {
  const snippet = (...children: unknown[]): Fields => node('snippet_definition', children, { name: 's' })

  it('C2-W-124: is not reported beside the values of two texts', () => {
    expect(written(snippet(text('a '), text(' \r')))).toEqual(
      ['{$s}: a  \r\n', ['field /children/0/children/0/value', 'field /children/0/children/1/value']])
  })

  it('C2-W-117: is reported where one of the changed texts has no report', () => {
    expect(written(paragraph(text('z \n'), text('\r')))[1]).toEqual(['structure /children/0', 'field /children/0/children/0/value'])
  })
})

describe('a row with a backtick in a reference key', () => {
  it.each(['| \\`\\` | <\\---- \\`\\` | [a`][] \\`` <-\\- |', '| \\`\\` | \\`\\` | ![a`][] \\`` <-\\- |'])('C2-B-169, C2-W-088: reads back: %s', (row) => {
    const tree = parse(`${row}\n\n[a\`]: u\n`)
    const { source, diagnostics } = writeWithDiagnostics(tree)
    expect(diagnostics).toEqual([])
    expect(treesEqual(parse(source), tree)).toBe(true)
  })

  it('C2-W-124: keeps the place of a loss in the texts beside it', () => {
    const tree = parse('| \\`\\` | \\`\\` | ![a`][] \\`` <-\\- |\n\n[a`]: u\n')
    const rest = paragraph(text('x'), text(' '), { type: 'comment', form: 'line', value: 'c' })
    const alone = written(rest)[1].map((entry) => entry.replace('/children/0/', '/children/2/'))
    const { diagnostics } = writeWithDiagnostics({ ...tree, children: [...tree.children, rest] } as unknown as DocumentNode)
    expect(diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)).toEqual(alone)
  })
})

describe('a blank line in a heading', () => {
  const [feed, blank, soft] = [text('a\n'), text(' '), { type: 'soft_break' }]
  const extension = node('inline_extension', [], { name: 'x.y', version: '1', fallback: [blank] })
  const at = (index: number): string => `/children/0/children/${index}`

  it.each([
    ['a text, a blank and a break', [feed, blank, soft, text('z')], [`field ${at(0)}/value`, `field ${at(1)}/value`, `structure ${at(2)}`]],
    ['a text, an empty text and a break', [feed, text(''), soft, text('z')], [`field ${at(0)}/value`]],
    ['a break, a blank and a text', [text('a'), soft, blank, text('\nz')], [`field ${at(2)}/value`, `field ${at(3)}/value`]],
    ['a blank extension between two texts', [feed, extension, text('\nz')],
      [`field ${at(0)}/value`, `structure ${at(1)}`, `field ${at(2)}/value`]],
  ])('C2-W-117: is reported at what makes it, not at the heading: %s', (_, children, losses) => {
    const document = { type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }],
      children: [node('heading', children, { level: 2 })] } as unknown as DocumentNode
    const { source, diagnostics } = writeWithDiagnostics(document)
    expect(source).toBe('== a\n\n   z\n')
    expect(diagnostics.filter(({ path }) => path?.startsWith('/children')).map(({ code, path }) => `${code.split('-')[0]} ${path}`)).toEqual(losses)
  })
})

describe('two hard breaks behind a mark over two lines of a line block', () => {
  it('C2-W-124: reports the first one, and not the one with a backslash', () => {
    const hard = { type: 'hard_break' }
    const mark = node('strong', [text('a'), { type: 'soft_break' }, text('b')])
    const line = '/children/0/children/0'
    expect(written(node('line_block', [node('line', [mark, hard, hard])]))).toEqual(['::: |\n*a\nb*\n\\\n:::\n', [
      `structure ${line}/children/0`, `structure ${line}/children/0/children/1`, `structure ${line}/children/1`]])
  })
})

describe('two hard breaks behind a mark and an extension of a line block', () => {
  it('C2-W-124: reports the break that loses its backslash', () => {
    const mark = node('strong', [text('a'), { type: 'soft_break' }, text('b')])
    const extension = node('inline_extension', [text('q')], { name: 'foo' })
    const line = '/children/0/children/0/children'
    const losses = written(node('line_block', [node('line', [mark, extension, { type: 'hard_break' }, text('c'), { type: 'hard_break' }])]))[1]
    expect(losses).toContain(`structure ${line}/2`)
    expect(losses).not.toContain(`structure ${line}/4`)
  })

  it('C2-W-124: reports only the break without a backslash in front of the extension', () => {
    const hard = { type: 'hard_break' }
    const mark = node('strong', [text('a'), { type: 'soft_break' }, text('b')])
    const extension = node('inline_extension', [text('q')], { name: 'foo' })
    const line = '/children/0/children/0/children'
    const losses = written(node('line_block', [node('line', [mark, hard, hard, extension, hard])]))[1]
    expect(losses.filter((entry) => /children\/[124]$/.test(entry))).toEqual([`structure ${line}/0/children/1`, `structure ${line}/1`])
  })
})

describe('a CR of a heading behind a paragraph that vanishes', () => {
  it('C2-W-016, C2-W-117: is not reported where it reads back', () => {
    const gone = paragraph(text('\r'), { type: 'soft_break' })
    const [source, losses] = written(node('block_quote', [gone, node('heading', [text('\r'), text('a\r')], { level: 2 })]))
    expect(source).toBe('> \r\n>\n> == \ra\r\n')
    expect(losses).toEqual(['field /children/0/children/0/children/0/value', 'structure /children/0/children/0/children/1',
      'field /children/0/children/1/children/1/value'])
  })
})

describe('an empty text behind the only comment of a paragraph', () => {
  it('C2-W-117: is reported at the paragraph, which has no content', () => {
    const comment = { type: 'comment', form: 'braced', value: 'c' }
    expect(written(paragraph(comment, text('')))).toEqual(['{% c %}\n', ['structure /children/0']])
  })
})
