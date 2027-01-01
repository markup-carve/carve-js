// C2-W-117, C2-W-016: a line ending behind the marker of a heading is reported, and the heading reads back (carve#8958).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const extension = (...fallback: Inline[]): Inline => ({ type: 'inline_extension', name: 'x.y', version: '1', children: [], fallback })
const soft: Inline = { type: 'soft_break' }
const ruby: Inline = { type: 'ruby', pairs: [] }
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 2, children })
const a: Block = { type: 'paragraph', children: [text('a')] }

/** The source, and the code and path of each loss without `children`. */
function write(...children: Block[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children,
    extensions: usedExtensions([{ name: 'x.y', version: '1', required: false, slots: [] }], children) }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

describe('a line ending in front of the content of a heading', () => {
  it.each<[string, Inline[], string[]]>([
    ['a CR in small caps and a line feed', [caps(text('\r')), text('\na')], ['structure /0/0', 'field /0/0/0/value', 'field /0/1/value']],
    ['a CR and a line feed in small caps', [text('\r'), caps(text('\na'))], ['field /0/0/value', 'structure /0/1', 'field /0/1/0/value']],
    ['a CR and a line feed in a fallback', [text('\r'), extension(text('\na'))],
      ['field /0/0/value', 'structure /0/1', 'field /0/1/fallback/0/value']],
    ['a CR and a soft break', [caps(text('\r')), soft, text('a')], ['structure /0/0', 'field /0/0/0/value', 'structure /0/1']],
    ['a CR, a ruby without pairs and a line feed', [text('\r'), ruby, text('\na')], ['field /0/0/value', 'structure /0/1', 'field /0/2/value']],
    ['two such line endings', [caps(text('\r')), text('\n'), caps(text('\r')), text('\na')],
      ['structure /0/0', 'field /0/0/0/value', 'field /0/1/value', 'structure /0/2', 'field /0/2/0/value', 'field /0/3/value']],
    ['two texts', [text('\r'), text('\na')], ['field /0/0/value', 'field /0/1/value']],
    ['one text', [text('\r\na')], ['field /0/0/value']],
    ['a line feed alone', [text('\na')], ['field /0/0/value']],
    ['a soft break alone', [soft, text('a')], ['structure /0/0']],
  ])('leaves the heading behind %s', (_, content, losses) => {
    const [source, reports] = write(heading(...content))
    expect(source).toBe('== a\n')
    expect(reports).toEqual(losses)
    expect(parse(source).children).toMatchObject([{ type: 'heading', level: 2, children: [text('a')] }])
  })

  it('leaves the heading in a container, behind another block and below its attributes', () => {
    const split = heading(caps(text('\r')), text('\na'))
    const lost = (path: string): string[] => [`structure ${path}/0`, `field ${path}/0/0/value`, `field ${path}/1/value`]
    expect(write({ type: 'block_quote', children: [a, split] })).toEqual(['> a\n>\n> == a\n', lost('/0/1')])
    expect(write({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [
      { type: 'list_item', children: [split] }, { type: 'list_item', children: [a, split] }] }))
      .toEqual(['- == a\n- a\n\n  == a\n', [...lost('/0/0/0'), ...lost('/0/1/1')]])
    expect(write({ ...split, attrs: { id: 'x' } } as Block)).toEqual(['{#x}\n== a\n', lost('/0')])
  })

  it('reports the line ends that the texts lose behind a blank line and in a section', () => {
    expect(write(heading(soft, text('a'), text('\n\nb'), text('\nc'), text('d\r'), soft, text('e'))))
      .toEqual(['== a\n\n   b\n   cd\r\n   e\n', ['structure /0/0', 'field /0/2/value', 'field /0/3/value', 'field /0/4/value']])
    expect(write(heading(caps(text('\r')), text('\n'), { type: 'strong', children: [text('\n\na'), text('\nb')] })))
      .toEqual(['== {*\n\n   a\n   b*}\n',
        ['structure /0/0', 'field /0/0/0/value', 'field /0/1/value', 'structure /0/2', 'field /0/2/0/value', 'field /0/2/1/value']])
    expect(write({ type: 'section', children: [heading(text('\r'), text('\na'), text('\nb')), a] }))
      .toEqual(['== a\n   b\n\na\n', ['structure /0', 'field /0/0/0/value', 'field /0/0/1/value', 'field /0/0/2/value']])
  })

  it('keeps the report of the opening break, and those of the nodes behind it, beside a blank line', () => {
    const ref: Inline = { type: 'footnote_ref', key: 'n', namespace: 'footnote' }
    expect(write(heading(soft, ref, soft, text('a\n\nb')))).toEqual(['== [^n]\n   a\n\n   b\n', ['structure /0/0', 'field /0/3/value']])
    expect(write(heading(text('\n\n'), { type: 'code', value: 'b' }, { type: 'raw_inline', format: 'html', value: 'c' })))
      .toEqual(['== `b``c`\\{=html}\n', ['field /0/0/value', 'structure /0/1']])
    const space: Inline = { type: 'non_breaking_space' }
    expect(write(heading(soft, space, text('\n\nb')))[1]).toEqual(['structure /0/0', 'structure /0/1', 'field /0/2/value'])
    expect(write(heading(soft, space, text('\r'), text('\n\nb')))[1])
      .toEqual(['structure /0/0', 'structure /0/1', 'field /0/2/value', 'field /0/3/value'])
  })

  it('names the nodes behind the opening break where texts make a blank line', () => {
    const [code, raw]: Inline[] = [{ type: 'code', value: 'a' }, { type: 'raw_inline', format: 'html', value: 'b' }]
    expect(write(heading(soft, code!, text(''), raw!, text('c\n\nd')))[1])
      .toEqual(['structure /0/0', 'structure /0/1', 'structure /0/2', 'field /0/4/value'])
    expect(write(heading(caps(soft), text('b'), text('\n'), text('\n'), text('a'))))
      .toEqual(['== b\n\n   a\n', ['structure /0/0', 'field /0/2/value', 'field /0/3/value']])
    expect(write(heading(caps(soft), text('a\n'), soft, text(' \r'), text('b'))))
      .toEqual(['== a\n\n    \rb\n', ['structure /0/0', 'field /0/1/value', 'field /0/3/value']])
  })

  it.each<[string, Inline, string, string[]]>([
    ['a CR', text('\r'), '== a\n   \r\n   z\n', ['field /0/1/value']],
    ['blanks', text('  '), '== a\n\n   z\n', ['field /0/1/value']],
    ['an empty text', text(''), '== a\n\n   z\n', []],
    ['empty small caps', caps(text('')), '== a\n\n   z\n', ['structure /0/1']],
  ])('names the texts of a blank line with %s between them, not the heading', (_, between, source, losses) => {
    for (const start of ['a\n', '\na\n']) {
      expect(write(heading(text(start), between, text('\nz')))).toEqual([source, ['field /0/0/value', ...losses, 'field /0/2/value']])
    }
  })

  it('reports the line end of a text beside the report of another field of it', () => {
    const last = { ...text('\nc'), lang: 'en' } as Inline
    expect(write(heading(caps(text('\n')), text('a\n\nb'), last))).toEqual(['== a\n\n   b\n   c\n',
      ['structure /0/0', 'field /0/0/0/value', 'field /0/1/value', 'field /0/2/lang', 'field /0/2/value']])
  })

  it('keeps a CR that content follows, and a line ending behind content', () => {
    expect(write(heading(caps(text('\r')), text('a')))).toEqual(['== \ra\n', ['structure /0/0']])
    expect(write(heading(soft, caps(text('\r')), text('a')))).toEqual(['== \ra\n', ['structure /0/0', 'structure /0/1']])
    expect(write(heading(caps(text('b\r')), text('\na')))).toEqual(['== b\r\n   a\n', ['structure /0/0', 'field /0/0/0/value', 'field /0/1/value']])
  })
})
