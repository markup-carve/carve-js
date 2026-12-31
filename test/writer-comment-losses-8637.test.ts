// C2-I-024, C2-W-059, C2-W-117, C2-X-023: what a line comment, a last line end and an unread extension source lose.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline, ListItemNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const code = (value: string): Inline => ({ type: 'code', value })
const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })

function written(children: DocumentNode['children']): [source: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children,
    extensions: usedExtensions([{ name: 'x.w', version: '1', required: false, slots: [] }], children) })
  return [source, diagnostics.map(({ code: name, path }) => `${name[0]} ${path ?? ''}`)]
}

const p = '/children/0/children'
const inStrong = [`s ${p}/0`, `f ${p}/0/children/1/value`]

describe('C2-W-117: a line comment takes each node behind it on its line (carve#8637)', () => {
  const holder = strong(text('q'), comment('hi'))
  it.each<[string, Inline[], string, string[]]>([
    ['a code span', [holder, code('x')], '{*q %% hi*}`x`', [...inStrong, `s ${p}/1`]],
    ['a code span behind a link', [{ type: 'link', href: 'u', children: [text('q'), comment('hi')] }, code('x')],
      '[q %% hi](u)`x`', [...inStrong, `s ${p}/1`]],
    ['the backslash of a hard break', [text('a'), comment('x'), hard, text('b')], 'a %% x\\\nb', [`f ${p}/1/value`, `s ${p}/2`]],
    ['an image', [holder, { type: 'image', src: 'x', alt: 'y' }], '{*q %% hi*}![y](x)', [...inStrong, `s ${p}/1`]],
    ['a mention', [holder, { type: 'mention', kind: 'user', target: 'x' }], '{*q %% hi*}@x', [...inStrong, `s ${p}/1`]],
    ['a wrapper with its content', [holder, strong(text('b'), code('c'))], '{*q %% hi*}*b`c`*',
      [...inStrong, `s ${p}/1`, `f ${p}/1/children/0/value`, `s ${p}/1/children/1`]],
    ['nothing below its line', [holder, code('x'), soft, code('y')], '{*q %% hi*}`x`\n`y`', [...inStrong, `s ${p}/1`]],
    ['two spans and a hard break', [holder, code('x'), text('z'), hard, text('b')], '{*q %% hi*}`x`z\\\nb',
      [...inStrong, `s ${p}/1`, `f ${p}/2/value`, `s ${p}/3`]],
  ])('reports %s', (_name, children, source, losses) => {
    expect(written([paragraph(...children)])).toEqual([`${source}\n`, losses])
  })

  it('reports nothing where the comment ends its line', () => {
    expect(written([paragraph(text('a'), comment('x'), soft, code('b'))])).toEqual(['a %% x\n`b`\n', []])
    expect(written([{ type: 'div', attrs: { classes: ['hardbreaks'] }, children: [paragraph(text('a'), comment('x'), hard, text('b'))] }]))
      .toEqual(['::: \\\na %% x\nb\n:::\n', []])
  })
})

it('C2-W-117: reports the soft break behind a carriage return at the end of a block (carve#8644)', () => {
  const losses = [`f ${p}/0/value`, `s ${p}/1`]
  expect(written([paragraph(text('a\r'), soft)])).toEqual(['a\r\n', losses])
  expect(written([{ type: 'heading', level: 1, children: [text('a\r'), soft] }])).toEqual(['= a\r\n', losses])
  expect(written([paragraph(text('a'), soft)])).toEqual(['a\n', losses.slice(1)])
  expect(written([paragraph(text('a\r'), soft, text('b'))])).toEqual(['a\r\nb\n', losses.slice(0, 1)])
})

describe('C2-X-023: a source that does not read back gives way to its fallback (carve#8645)', () => {
  const wiki = (body: string, fallback: string): Inline => ({ type: 'inline_extension', name: 'x.w', version: '1', children: [],
    fallback: [text(fallback)], source: { form: 'inline', name: 'wiki', body } })
  const core: Inline = { type: 'inline_extension', name: 'wiki', children: [text('`a')] }

  it('counts a core extension written in the same form', () => {
    expect(written([paragraph(wiki('`a', 'f'), code('c')), paragraph(core)])).toEqual(['f`c`\n\n:wiki[`a]\n', [`s ${p}/0`]])
    expect(written([paragraph(core), paragraph(wiki('`a', 'f'))])).toEqual([':wiki[`a]\n\n:wiki[`a]\n', []])
  })

  it('keeps the source that reads back once the one before it is replaced', () => {
    expect(written([paragraph(wiki('`a', '!'), wiki('d', 'f'), code('c')), paragraph(wiki('`a', '!'))]))
      .toEqual(['!:wiki[d]`c`\n\n:wiki[`a]\n', [`s ${p}/0`]])
  })

  it('tests each occurrence of an extension that stands twice', () => {
    const twice = wiki('`a', 'f')
    expect(written([paragraph(twice, code('c')), paragraph(twice)])).toEqual(['f`c`\n\n:wiki[`a]\n', [`s ${p}/0`]])
  })

  it('keeps a source that reads back behind many that do not, beside long text', () => {
    const lines = Array.from({ length: 7 }, () => [wiki('`a', 'f'), code('c'), soft]).flat()
    const long = `${'word '.repeat(1000)}x`
    expect(written([paragraph(...lines, wiki('`a', '!'), wiki('d', 'f'), code('c')), paragraph(text(long))])[0])
      .toBe(`${'f`c`\n'.repeat(7)}!:wiki[d]\`c\`\n\n${long}\n`)
  })

  it.each([9, 12])('replaces each of %d sources beside long text', (count) => {
    const lines = Array.from({ length: count }, (_, at) => [...(at === 0 ? [] : [soft]), wiki('`a', 'f'), code('c')]).flat()
    const long = 'word '.repeat(840)
    expect(written([paragraph(...lines), paragraph(text(`${long}x`))])).toEqual([
      `${'f`c`\n'.repeat(count)}\n${long}x\n`, Array.from({ length: count }, (_, at) => `s ${p}/${at * 3}`)])
  })
})

describe('C2-W-124: only the nodes that a comment took are reported, each at its own place', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['behind a line feed in an image', [text('hello'), comment('hi'), { type: 'image', src: 'x', alt: 'a\nb' }, code('x')],
      'hello %% hi![a\nb](x)`x`', [`f ${p}/1/value`, `s ${p}/2`]],
    ['behind percent signs that a code span took', [{ type: 'citation_group', raw: '`', children: [] }, comment('hi`'), strong(text('x'))],
      '` %% hi`*x*', [`s ${p}/0`, `s ${p}/1`]],
  ])('reports no node %s', (_name, children, source, losses) => {
    expect(written([paragraph(...children)])).toEqual([`${source}\n`, losses])
  })

  it('names the taken occurrence of a node that stands twice', () => {
    const twice = code('x')
    expect(written([paragraph(twice), paragraph(strong(text('q'), comment('hi')), twice)])[1])
      .toEqual(['s /children/1/children/0', 'f /children/1/children/0/children/1/value', 's /children/1/children/1'])
  })

  it('leaves the content behind a comment that a caption leaves out', () => {
    const item = (block: Block): ListItemNode => ({ type: 'list_item', children: [block] })
    const items = [item({ type: 'comment', form: 'line', value: '' }), item(paragraph(text('B'))), item(paragraph(text('C')))]
    const image = paragraph({ type: 'image', src: 'i', alt: 'x' })
    const [source, losses] = written([{ ...image, role: 'image', caption: { type: 'caption',
      children: [{ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: items }] } } as Block])
    expect(source).toBe('![x](i)\n^ B C\n')
    expect(losses.filter((loss) => loss.startsWith('f ') || loss.endsWith('/caption'))).toEqual([])
  })

  it('reads the title of a div', () => {
    const [, losses] = written([{ type: 'div', attrs: { classes: ['note'] }, title: [text('q'), comment('hi\n'), code('x'), text('y')],
      children: [paragraph(text('b'))] }])
    expect(losses).toContain('s /children/0/title/2')
  })
})

describe.each(['hi', 'hi\nz'])('C2-W-059: a line comment alone in a line of a line block has no spelling (carve#8649): %j', (value) => {
  const stanza = (...lines: Inline[][]): Block =>
    ({ type: 'line_block', children: lines.map((children) => ({ type: 'line', children })) })
  const item = (block: Block): Block =>
    ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [block] }] })
  const three = stanza([text('a')], [comment(value)], [text('b')])

  it('writes the line empty and reports the comment', () => {
    expect(written([stanza([comment(value)])])).toEqual(['::: |\n\n:::\n', [`s ${p}/0/children/0`]])
    expect(written([three])).toEqual(['::: |\na\n\nb\n:::\n', [`s ${p}/1/children/0`]])
    expect(written([item(three)])).toEqual(['- ::: |\n  a\n\n  b\n  :::\n', [`s ${p}/0/children/0/children/1/children/0`]])
  })

  it('leaves out each comment of a line of comments, and keeps the one behind text', () => {
    const line = `${p}/0/children/0/children/0/children`
    expect(written([item(stanza([comment(value), comment('y')], [text('b')]))]))
      .toEqual(['- ::: |\n\n  b\n  :::\n', [`s ${line}/0`, `s ${line}/1`]])
    expect(written([item(stanza([text('a'), comment(value)], [text('b')]))])).toEqual([
      `- ::: |\n  a\n%% ${value.replace('\n', ' ')}\n  b\n  :::\n`, value === 'hi' ? [] : [`f ${line}/1/value`]])
  })
})
