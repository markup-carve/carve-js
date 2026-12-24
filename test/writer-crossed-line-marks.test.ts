// C2-A-069, C2-W-117, C2-W-124: a mark over two lines of a line block, and a hard break behind a line comment that stands alone.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const stanza = (...lines: Inline[][]): Block => ({ type: 'line_block', children: lines.map((children) => ({ type: 'line', children })) })

function write(...children: Block[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code === 'structure-unspellable' ? 's' : 'f'} ${path}`)]
}

describe('a mark over two lines of a line block', () => {
  for (const [name, end] of [['soft', soft], ['hard', hard]] as const) {
    it(`is reported with its ${name} break, and nothing else is`, () => {
      const crossed = strong(text('a'), end, text('b'))
      expect(write(stanza([crossed]))).toEqual(['::: |\n*a\nb*\n:::\n', ['s /children/0/children/0/children/0', 's /children/0/children/0/children/0/children/1']])
      expect(write(stanza([text('c')], [crossed], [text('d')]))[1])
        .toEqual(['s /children/0/children/1/children/0', 's /children/0/children/1/children/0/children/1'])
      expect(write(stanza([crossed, text(' '), strong(text('q'))]))[1])
        .toEqual(['s /children/0/children/0/children/0', 's /children/0/children/0/children/0/children/1'])
      expect(write(stanza([{ type: 'link', href: '/u', children: [text('k'), crossed] }]))[1]).toEqual([
        's /children/0/children/0/children/0', 's /children/0/children/0/children/0/children/1',
        's /children/0/children/0/children/0/children/1/children/1',
      ])
    })
  }

  it('is reported where the break ends the mark', () => {
    const [mark, end] = ['s /children/0/children/0/children/0', 's /children/0/children/0/children/0/children/1']
    expect(write(stanza([strong(text('x'), hard), text('y')]))).toEqual(['::: |\n{*x\n*}y\n:::\n', [mark, end]])
    expect(write(stanza([strong(strong(text('x')), hard), text('y')]))[1]).toEqual([mark, end])
    expect(write(stanza([strong(text('x'), soft), text('y')]))[1]).toEqual([mark, end])
  })

  it('is reported alone where its hard break keeps the backslash', () => {
    for (const content of [[text('x '), hard], [hard, text('x')], [text('x'), { type: 'non_breaking_space' }, hard]] as Inline[][]) {
      expect(write(stanza([strong(...content), text('y')]))[1]).toEqual(['s /children/0/children/0/children/0'])
    }
  })

  it('does not hide the loss of an equal node in another line or block', () => {
    const comment: Inline = { type: 'comment', form: 'line', value: 'c' }
    const places = write(stanza([strong(text('a'), soft, text('b'))], [comment, text('q')]), paragraph(text('z'), text(' '), comment))[1]
    expect(places).toContain('s /children/0/children/1/children/0')
    expect(places.filter((place) => place.includes('/children/1/children/2'))).toEqual([])
  })

  it('does not hide another loss of the block', () => {
    expect(write(stanza([strong(text('a'), soft, text('b'))], [text('c\u0007 ')]))[1])
      .toEqual(expect.arrayContaining(['s /children/0/children/0/children/0', 'f /children/0/children/1/children/0/value']))
  })
})

describe('a hard break behind a line comment that starts its paragraph', () => {
  it('is reported beside the comment', () => {
    for (const value of ['c', 'c\\', '']) {
      const comment: Inline = { type: 'comment', form: 'line', value }
      for (const rest of [[], [text('b')]]) {
        expect(write(paragraph(comment, hard, ...rest), paragraph(text('z')))[1]).toEqual(['s /children/0/children/0', 's /children/0/children/1'])
      }
    }
  })
})
