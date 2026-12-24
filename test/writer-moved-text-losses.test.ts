// C2-W-117, C2-W-124: every text and comment field that a comment or a line end changed is reported at its own path
// (carve#8461, carve#8463, carve#8464).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { mathBlock } from '../src/extensions/standard/math-block.ts'
import { parse, wikiExtension, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const raw = (value: string): Inline => ({ type: 'citation_group', raw: value, children: [] })
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const quote = (...children: Inline[]): Block => ({ type: 'block_quote', children: [paragraph(...children)] })
const lines = (...children: Inline[]): Block => ({ type: 'line_block', children: [{ type: 'line', children }] })

function check(block: Block, source: string, expected: string[]): void {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [block] }
  const before = structuredClone(document)
  const written = writeWithDiagnostics(document)
  expect(written.source).toBe(source)
  expect(written.diagnostics.map(({ code, path }) => `${code[0]} ${path?.replace('/children/0/', '')}`)).toEqual(expected)
  expect(document).toEqual(before)
}

describe('fields of joined text', () => {
  it('reports a carriage return behind a trimmed blank', () => {
    check(lines(text('a\r\nb'), text(' c\r '), comment('note')), '::: |\na\r\nb c\r\n:::\n',
      ['f children/0/children/0/value', 'f children/0/children/1/value', 's children/0/children/2'])
  })

  it('reports each blank behind a comment with a line feed', () => {
    check(paragraph(text('A'), comment('hi\n'), text(' '), text(' '), text(' b')), 'A %% hi    b\n',
      ['f children/1/value', 'f children/2/value', 'f children/3/value', 'f children/4/value'])
  })

  it('reports each text behind a comment with a line feed inside', () => {
    check(paragraph(text('A'), comment('hi\nz'), text('\t'), text(' '), text(' b')), 'A %% hi z\t  b\n',
      ['f children/1/value', 'f children/2/value', 'f children/3/value', 'f children/4/value'])
  })

  const all = ['f children/1/value', 'f children/2/value', 'f children/3/value', 'f children/4/value']
  const wrapped = ['s children/1', 'f children/1/children/1/value', ...all.slice(1)]
  const inQuote = (paths: string[]): string[] => paths.map((entry) => entry.replace(' ', ' children/0/'))
  it('reports each text a line comment consumes', () => {
    check(paragraph(text('a'), comment('note'), text('x'), text(' y'), text('\nd')), 'a %% notex y\nd\n', all)
    const content = [text('a'), caps(text('foo'), comment('hi')), text('x'), text(' y'), text('\nz')]
    check(paragraph(...content), 'afoo %% hix y\nz\n', wrapped)
    check(quote(...content), '> afoo %% hix y\n> z\n', inQuote(wrapped))
  })

  it('writes a space for each line feed of a comment value', () => {
    const content = [text('a'), comment('hi\n%% next'), text('x'), text(' y'), soft, text('z')]
    check(paragraph(...content), 'a %% hi %% nextx y\nz\n', all.slice(0, 3))
    check(quote(...content), '> a %% hi %% nextx y\n> z\n', inQuote(all.slice(0, 3)))
    check({ type: 'heading', level: 1, children: [comment('`a\nb %% c`'), text('x'), text(' y')] },
      '= %% `a b %% c`x y\n', ['f children/0/value', 'f children/1/value', 'f children/2/value'])
  })

  it('reports a comment that the one before it takes', () => {
    check(paragraph({ type: 'strong', children: [comment('hi'), comment('hi'), text('x'), text(' y'), soft, text('z')] }),
      '{* %% hi %% hix y\nz*}\n',
      ['f children/0/children/0/value', 's children/0/children/1', 'f children/0/children/2/value', 'f children/0/children/3/value'])
  })

  it('reports a blank before a wrapper that writes nothing', () => {
    check(paragraph(text(' a'), text(' b '), caps()), ' a b \n', ['f children/0/value', 'f children/1/value', 's children/2'])
    check(lines(text('a\r\nb'), text(' c '), caps(soft), text('z')), '::: |\na\r\nb c \nz\n:::\n',
      ['f children/0/children/0/value', 'f children/0/children/1/value', 's children/0/children/2', 's children/0/children/2/children/0'])
  })
})

it('reports the fields inside a lost wrapper (carve#8463)', () => {
  check(paragraph(caps(comment('note'), text('xy\nz'))), '%% notexy\nz\n',
    ['s children/0', 'f children/0/children/0/value', 'f children/0/children/1/value'])
})

it('reports the text behind raw citations that open a comment (carve#8464)', () => {
  const citations = [text('a'), raw('abc'), raw(' %% ](u)')]
  const lost = ['s children/1', 's children/2']
  check(paragraph(...citations, text('xy\nz')), 'aabc %% ](u)xy\nz\n', [...lost, 'f children/3/value'])
  check(paragraph(...citations, text('x'), text('y'), text('\nz')), 'aabc %% ](u)xy\nz\n',
    [...lost, 'f children/3/value', 'f children/4/value', 'f children/5/value'])
})

it('reports only the heading that reads back as a paragraph (C2-W-124)', () => {
  check({ type: 'heading', level: 1, children: [text('\r')] }, '= \r\n', ['s /children/0'])
})

it('keeps the loss at a blank that also stands in the next wrapper', () => {
  check(paragraph(text(' '), caps(), { type: 'strong', children: [text(' x ')] }), ' {* x *}\n',
    ['f children/0/value', 's children/1'])
})

it('gives a carriage return at the line end to the last text that has one', () => {
  check(paragraph(text(' a'), text('b\r'), text('\r')), ' ab\r\r\n', ['f children/0/value', 'f children/2/value'])
})

it('keeps the loss of a blank that the spelling of a lost node could give', () => {
  const inner: Inline = { type: 'comment', form: 'braced', value: 'hi\n%% next' }
  check(paragraph(text(' '), caps(caps(inner), raw('%% hi')), text('ab ')), ' {% hi\n%% next %}%% hiab\n',
    ['f children/0/value', 's children/1', 's children/1/children/0', 'f children/1/children/0/children/0/value',
      's children/1/children/1', 'f children/2/value'])
})

it('reports no field of a fallback that is not written', () => {
  const tree = parse(':wiki[- x\ny]', { extensions: [wikiExtension], positions: false })
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path).filter((path) => path?.includes('fallback'))).toEqual([])
})

it('reports nothing outside a claimed extension whose source holds a comment', () => {
  const tree = parse(':wiki[hi {% hi %}] fine', { extensions: [wikiExtension], positions: false })
  const host = tree.children[0]
  if (host?.type !== 'paragraph') throw new Error('no paragraph')
  host.children.push(caps())
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/2'])
})

it('reports each of several texts behind a long blank', () => {
  check(paragraph(text('A'), comment('hi\n'), text(' '.repeat(200)), text(' '), text(' b')), `A %% hi${' '.repeat(203)}b\n`,
    ['f children/1/value', 'f children/2/value', 'f children/3/value', 'f children/4/value'])
})

it('reports the texts of a caption', () => {
  const caption = { type: 'caption' as const, children: [paragraph(text('a'), comment('note'), text('x'), text(' y'), text('\nd'))] }
  const written = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [{ type: 'code_block', value: 'c\n', caption }] } as DocumentNode)
  expect(written.diagnostics.map(({ path }) => path?.replace('/children/0/caption/children/0/', '')))
    .toEqual(['children/1/value', 'children/2/value', 'children/3/value', 'children/4/value'])
})

it('reports nothing in a field that is left out', () => {
  const paths = ['x y', 'xy'].map((value) => writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
    paragraph({ type: 'image', src: 'a.png', alt: 'alt', longDescription: [paragraph(text(value))] })] })
    .diagnostics.map(({ path }) => path))
  expect(paths[0]).toEqual(paths[1])
})

it('keeps a plain extension beside a claimed one of its name', () => {
  const tree = parse(':wiki[hey]', { extensions: [wikiExtension], positions: false })
  const host = tree.children[0]
  if (host?.type !== 'paragraph') throw new Error('no paragraph')
  host.children.unshift({ type: 'inline_extension', name: 'wiki', children: [text('hello world')] }, text(' '))
  host.children.push(caps())
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/3'])
})

it('reports the texts of the caption of a claimed fence', () => {
  const { extensions } = mathBlock()
  const tree = parse('```math\nx\n```\n^ c\n', { extensions, positions: false })
  const node = tree.children[0]
  const fence = node?.type === 'block_extension' ? node.fallback[0] : undefined
  if (fence?.type !== 'code_block' || fence.caption === undefined) throw new Error('no caption')
  fence.caption.children = [paragraph(text('a'), comment('note'), text('x'), text(' y'), text('\nd'))]
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path?.split('/').slice(-3).join('/')))
    .toEqual(['children/1/value', 'children/2/value', 'children/3/value', 'children/4/value'])
})

it('counts no unwritten fallback toward its bound', () => {
  const tree = parse(':wiki[hey]', { extensions: [wikiExtension], positions: false })
  const host = tree.children[0]
  const node = host?.type === 'paragraph' ? host.children[0] : undefined
  if (host?.type !== 'paragraph' || node?.type !== 'inline_extension') throw new Error('no extension')
  node.fallback = [text('a'.repeat(300_000))]
  host.children.push(comment('note'), text('x'), text('y'))
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path?.replace('/children/0/', '')))
    .toEqual(['children/1/value', 'children/2/value', 'children/3/value'])
})

it('reports an empty comment that takes the one behind it', () => {
  check(paragraph({ type: 'strong', children: [comment(''), comment('note'), soft, text('z')] }), '{* %% %% note\nz*}\n',
    ['f children/0/children/0/value', 's children/0/children/1'])
})

it('gives no neighbor to the dropped space of a line comment', () => {
  check(paragraph(text('A'), comment('hi\nz '), caps(text(' b'))), 'A %% hi z b\n',
    ['f children/1/value', 's children/2', 'f children/2/children/0/value'])
})

it('reports nothing inside a long description, which the source does not hold', () => {
  const image: Inline = { type: 'image', src: 'u', alt: 'a', tooltip: 'bad\nline',
    longDescription: [{ type: 'paragraph', children: [text('a b')] }] }
  const { diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [paragraph(image)] })
  expect(diagnostics.map(({ path }) => path)).not.toContain('/children/0/children/0/longDescription/0/children/0/value')
})
