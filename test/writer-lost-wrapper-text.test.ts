import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
import type { DocumentNode, Inline, SmallCapsNode, TextNode } from '../src/ast.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const caps = (...children: Inline[]): SmallCapsNode => ({ type: 'small_caps', children })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const span = (...children: Inline[]): Inline => ({ type: 'span', children })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const extension = (...fallback: Inline[]): Inline => ({ type: 'inline_extension', name: 'test.box', version: '1', children: [], fallback })

function written(block: DocumentNode['children'][number]): [string, string[]] {
  const document: DocumentNode = {
    type: 'document', astVersion: '3.0', children: [block],
    extensions: usedExtensions([{ name: 'test.box', version: '1', required: false, slots: [] }], block),
  }
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document, 'the supplied tree is not changed').toEqual(before)
  return [source, diagnostics.map(({ code, path }) => `${code} ${(path ?? '').replace('/children/0', '')}`)]
}
const paragraph = (...children: Inline[]): [string, string[]] => written({ type: 'paragraph', children })
const lost = (path: string): string => `structure-unspellable /children/${path}`
const field = (path: string): string => `field-unspellable /children/${path}/value`

describe('C2-W-006: text below a wrapper that is not written reads back as text (carve#8612)', () => {
  it.each([
    [[caps(text('*b*'))], '\\*b*\n', ['0']],
    [[text('a '), caps(text(':wiki[x]'))], 'a \\:wiki[x]\n', ['1']],
    [[text('q#'), caps(text(':wiki[x]')), text('z')], 'q#\\:wiki[x]z\n', ['1']],
    [[caps(caps(text('`c`')))], '\\`c\\`\n', ['0', '0/children/0']],
    [[strong(caps(text('/b/')))], '*\\/b/*\n', ['0/children/0']],
  ])('%j', (children, source, paths) => {
    expect(paragraph(...children)).toEqual([source, paths.map(lost)])
  })

  it('takes the backslashes it takes without the wrapper', () => {
    for (const value of ['*b*', '_*x*_', '<x:y> <b>', '`a` `b` <b>', '{k="]"}]', '[a](u)', '^[n]', '{=m=}', '"q"', '\\*a*', 'a -- b']) {
      expect(paragraph(caps(text(value)))[0], value).toBe(paragraph(text(value))[0])
    }
  })
})

describe('C2-W-151: a node that is not written does not count as something behind a blank (carve#8641)', () => {
  it.each([
    ['a break in small caps', [text('b '), caps(soft), text('z')], 'b\nz\n', ['1']],
    ['empty small caps', [text('b '), caps()], 'b\n', ['1']],
    ['empty small caps and an empty text', [text('b '), caps(), text('')], 'b\n', ['1']],
    ['the end of small caps', [caps(text('b ')), soft, text('z')], 'b\nz\n', ['0']],
    ['nested small caps', [text('b '), caps(caps(soft)), text('z')], 'b\nz\n', ['1', '1/children/0']],
    ['small caps of a blank', [text('b '), caps(text('\t')), soft, text('z')], 'b\nz\n', ['1']],
    ['an empty pair', [text('b '), strong(), soft, text('z')], 'b\nz\n', ['1']],
    ['the fallback of an extension', [extension(text('b ')), soft, text('z')], 'b\nz\n', ['0']],
    ['small caps in a pair', [strong(text('b '), caps(soft), text('z'))], '*b\nz*\n', ['0/children/1']],
  ])('%s', (_name, children, source, paths) => {
    expect(paragraph(...children)).toEqual([source, paths.map(lost)])
  })

  it('keeps a blank with written content behind it', () => {
    const ruby: Inline = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [], annotation: [] }] }
    expect(paragraph(text('b '), ruby, soft, text('z'))).toEqual(['b ()\nz\n', [lost('1')]])
    expect(paragraph(strong(text('b '), caps()), soft, text('z'))).toEqual(['{*b *}\nz\n', [lost('0/children/1')]])
    expect(paragraph(text('b '), caps(), text('c'))).toEqual(['b c\n', [lost('1')]])
  })

  it('reports a no-break space at the end of small caps before a break', () => {
    expect(paragraph(caps(text('b'), { type: 'non_breaking_space' }), soft, text('z')))
      .toEqual(['b\u00a0\nz\n', [lost('0'), lost('0/children/1')]])
  })

  it('C2-W-022: drops a blank before a line feed in a text, which stays the loss', () => {
    expect(paragraph(text('b\nz'))).toEqual(['b\nz\n', [field('0')]])
    expect(paragraph(text('b \t\nz'))).toEqual(['b\nz\n', [field('0')]])
    expect(paragraph(text('b '), text('\nz'))).toEqual(['b\nz\n', [field('1')]])
    expect(paragraph(text('b '), caps(text(' \nz')))).toEqual(['b\nz\n', [lost('1'), field('1/children/0')]])
    expect(written({ type: 'heading', level: 1, children: [text('b \nz')] })).toEqual(['= b\n  z\n', [field('0')]])
  })
})

describe('C2-W-159: a hard break at the end of a snippet value is a backslash (carve#8655)', () => {
  const snippet = (...children: Inline[]): [string, string[]] => written({ type: 'snippet_definition', name: 'v', children })

  it('in a supplied tree', () => {
    expect(snippet(text('a'), hard)).toEqual(['{$v}: a\\\n', []])
    expect(snippet(hard)).toEqual(['{$v}: \\\n', []])
    expect(snippet(strong(text('a')), hard)).toEqual(['{$v}: *a*\\\n', []])
  })

  it('with every other break as a space and a loss at the break (carve-js#6835)', () => {
    expect(snippet(text('a'), hard, text('b'))).toEqual(['{$v}: a b\n', [lost('1')]])
    expect(snippet(text('a'), hard, text('b'), hard)).toEqual(['{$v}: a b\\\n', [lost('1')]])
    expect(snippet(text('a'), soft)).toEqual(['{$v}: a\n', [lost('1')]])
    expect(snippet(strong(text('a'), hard))).toEqual(['{$v}: {*a *}\n', [lost('0/children/1')]])
  })

  it('in formatted source', () => {
    for (const [source, expected] of [['{$v}: a\\\n', '{$v}: a\\\n'], ['{$v}: \\ \n', '{$v}: \\\n'], ['{$v}: a\\\nb\n', '{$v}: a\\\n\nb\n']] as const) {
      expect(formatWithDiagnostics(source)).toMatchObject({ source: expected, diagnostics: [] })
    }
  })
})

describe('C2-W-125: a closing bracket behind a backslash in a span inside a pair', () => {
  it.each([
    [strong(text('c'), span(text('d\\z]'))), '*c[d\\z\\]]{}*\n'],
    [strong(text('c'), span(text('d\\'), text('z]'))), '*c[d\\z\\]]{}*\n'],
    [strong(text('c'), span(text('d\\\\z]'))), '*c[d\\\\\\z\\]]{}*\n'],
    [{ type: 'emphasis', children: [text('c'), span(text('\\é]'))] } satisfies Inline, '/c[\\é\\]]{}/\n'],
  ])('takes its backslash: %j', (node, source) => {
    expect(paragraph(node)).toEqual([source, []])
    expect(parse(source).children).toHaveLength(1)
  })
})

describe('C2-W-088: a balanced pair before a blank caret label', () => {
  it.each([
    ['\\^[[x] [^](/u) [^b](/u)\n', '\\^[[x] \\[^](/u) [^b](/u)\n'],
    ['\\^[[][^](/u)\n', '\\^[[]\\[^](/u)\n'],
    ['\\^[[x]\\][^][*](/u)\n', '\\^[[x]\\][^][*](/u)\n'],
    ['\\^[\\][^][{.c}](/u)\n', '\\^[\\][^][{.c}](/u)\n'],
  ])('stays bare where only the bulk step asks for it: %j', (source, expected) => {
    expect(formatWithDiagnostics(source)).toMatchObject({ source: expected, diagnostics: [] })
    expect(formatWithDiagnostics(expected).source).toBe(expected)
  })
})

describe('a text node at two places, or a frozen one', () => {
  it('drops the blank only where a line ends behind it', () => {
    const shared = text('x ')
    expect(paragraph(shared, caps(shared))).toEqual(['x x\n', [lost('1')]])
    const lines = text('a \nb ')
    expect(paragraph(lines, soft, lines)[0]).toBe('a\nb\na\nb\n')
  })

  it('writes a frozen text', () => {
    expect(paragraph(Object.freeze(text('a \nb')))).toEqual(['a\nb\n', [field('0')]])
    expect(paragraph(text('a'), caps(Object.freeze(text('b '))))).toEqual(['ab\n', [lost('1')]])
  })
})

it('C2-A-175: no run of hyphens crosses the parentheses of a lost ruby', () => {
  const ruby: Inline = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [text('b-')], annotation: [text('-a')] }] }
  expect(paragraph(text('x -- '), ruby)).toEqual(['x -\\- b-(-a)\n', [lost('1')]])
})
