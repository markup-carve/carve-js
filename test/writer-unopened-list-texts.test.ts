// C2-B-067, C2-W-088, C2-W-117: a leaf without content and a list that no term opens are lost, and the texts in and behind
// them still take the escapes that keep them text.
import { describe, expect, it } from 'vitest'
import type { Block, DefinitionListNode, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const term = (value: string): Entry => ({ type: 'definition_term', children: [text(value)] })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const list = (...children: Entry[]): Block => ({ type: 'definition_list', children })

function write(...children: Block[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code === 'structure-unspellable' ? 's' : 'f'} ${path}`)]
}

describe('text beside a lost leaf', () => {
  const LIST = 's /children/0'
  const TERM = 's /children/0/children/0'

  it.each([['*b*', '\\*b*'], ['[a](u)', '\\[a](u)'], ['^[n]', '^\\[n]'], ['-- y', '-\\- y'], ['{% c %}', '\\{% c %}']])(
    'keeps %j text in a list without a first term', (value, escaped) => {
      const content = (): Entry => description(paragraph(text(value)))
      expect(write(list(content()))).toEqual([`: ${escaped}\n`, [LIST]])
      expect(write(list(term(''), content()))).toEqual([`: ${escaped}\n`, [LIST, TERM]])
      expect(write(list(term(''), content(), term(value), content())))
        .toEqual([`: ${escaped}\n:: ${escaped}\n: ${escaped}\n`, [LIST, TERM]])
    })

  it('keeps each block of a description text, and the list that a later term opens', () => {
    const content = description(paragraph(text('*b*')), paragraph(text('*c*')))
    expect(write(list(term(''), content))).toEqual([': \\*b*\n\n  \\*c*\n', [LIST, TERM]])
  })

  it('names only the empty term where the next one opens the list', () => {
    expect(write(list(term(''), term('k'), description(paragraph(text('*b*')))))).toEqual([':: k\n: \\*b*\n', [TERM]])
  })

  it('keeps the text behind an empty heading of a quote text', () => {
    const heading: Block = { type: 'heading', level: 1, children: [text('')] }
    expect(write({ type: 'block_quote', children: [heading, paragraph(text('*b*'))] })).toEqual(['> \\*b*\n', [TERM]])
  })

  it('reads a description that ends in a break, or has no text, as its line', () => {
    const next = (): Entry => description(paragraph(text('*b*')))
    expect(write(list(description(paragraph(text('x'), { type: 'hard_break' })), next()))).toEqual([': x\\\n: \\*b*\n', [LIST]])
    expect(write(list(description(paragraph(text('x'), { type: 'soft_break' })), next()))[0]).toBe(': x\n: \\*b*\n')
    expect(write(list(description(paragraph(text('a')), paragraph(text(''))), term('*q*'), next())))
      .toEqual([': a\n\n\n:: \\*q*\n: \\*b*\n', [LIST]])
  })

  it('takes many entries and many blocks', () => {
    const count = 3000
    const lines = Array.from({ length: count }, () => description(paragraph(text('*b*'))))
    expect(write(list(...lines))).toEqual([': \\*b*\n'.repeat(count), [LIST]])
  })
})
