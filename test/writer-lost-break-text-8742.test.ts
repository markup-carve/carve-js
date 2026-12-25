// C2-W-088, C2-W-117: the text behind a break that does not read back keeps its escapes, and each lost node is reported
// (carve#8742).
import { describe, expect, it } from 'vitest'
import type { Block, DefinitionListNode, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const term = (...children: Inline[]): Entry => ({ type: 'definition_term', children })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const list = (...children: Entry[]): Block => ({ type: 'definition_list', children })
const b = (): Entry => description(paragraph(text('*b*')))

/** The source of `block`, and the paths of its losses without `children`. */
function write(block: Block): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [block] }
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document).toEqual(before)
  expect(diagnostics.every(({ code }) => code === 'structure-unspellable')).toBe(true)
  return [source, diagnostics.map(({ path }) => path!.replaceAll('/children', ''))]
}

describe('a hard break that ends its line of a line block', () => {
  const lines = (...content: Inline[][]): Block =>
    ({ type: 'line_block', children: content.map((children) => ({ type: 'line', children })) })

  it('is reported where the line goes on behind it', () => {
    expect(write(lines([hard, text('a--')]))).toEqual(['::: |\n\\\na-\\-\n:::\n', ['/0/0/0']])
    expect(write(lines([text('x '), hard, text('*b*')]))).toEqual(['::: |\nx \\\n\\*b*\n:::\n', ['/0/0/1']])
    expect(write(lines([hard, hard, text('a--')]))).toEqual(['::: |\n\\\n\\\na-\\-\n:::\n', ['/0/0/0', '/0/0/1']])
  })

  it('is no loss at the end of its line', () => {
    expect(write(lines([hard], [text('a--')]))).toEqual(['::: |\n\\\na-\\-\n:::\n', []])
  })
})

describe('a description list that a break ends', () => {
  it('keeps the text behind a blank line in a term', () => {
    expect(write(list(term(hard, soft, text('a--')), description(paragraph(text('b--'))))))
      .toEqual([':: \\\n\n   a-\\-\n: b-\\-\n', ['/0/0/1', '/0/1']])
    expect(write(list(term(text('x'), soft, soft, text('*a*')), b(), term(text('*c*')))))
      .toEqual([':: x\n\n   \\*a*\n: \\*b*\n:: \\*c*\n', ['/0/0/2', '/0/1', '/0/2']])
    expect(write(list(term(text('x'), hard, soft, text('*a*'), soft, soft, text('*d*')), b())))
      .toEqual([':: x\\\n\n   \\*a*\n\n   \\*d*\n: \\*b*\n', ['/0/0/2', '/0/0/5', '/0/1']])
  })

  it('keeps the text behind a description without content', () => {
    const next = (): Entry => term(text('*b*'))
    const written = ':: a\n:\n:: \\*b*\n'
    expect(write(list(term(text('a')), description(paragraph(soft)), next()))).toEqual([written, ['/0/1', '/0/1/0/0', '/0/2']])
    expect(write(list(term(text('a')), description(paragraph(text(''))), next()))).toEqual([written, ['/0/1', '/0/2']])
    expect(write(list(term(text('a')), description(), next()))).toEqual([written, ['/0/1', '/0/2']])
    expect(write(list(term(text('a')), description(paragraph(soft, text('*c*'))), next())))
      .toEqual([':: a\n:\n  \\*c*\n:: \\*b*\n', ['/0/1', '/0/2']])
    expect(write(list(term(text('a')), description(paragraph(soft), paragraph(text('*c*'))), next())))
      .toEqual([':: a\n:\n\n  \\*c*\n:: \\*b*\n', ['/0/1', '/0/1/0/0', '/0/2']])
  })

  it('goes on behind a bare marker that the paragraph above it takes', () => {
    expect(write(list(term(text('a')), b(), description(paragraph(soft)), term(text('*c*')), b())))
      .toEqual([':: a\n: \\*b*\n:\n:: \\*c*\n: \\*b*\n', ['/0/2', '/0/2/0/0']])
  })

  it('is lost where its first term starts with the break', () => {
    expect(write(list(term(soft, text('*a*')), b()))).toEqual(['::\n   \\*a*\n: \\*b*\n', ['/0']])
  })

  it('goes on behind a comment and behind a quote', () => {
    const comment: Entry = { type: 'comment', form: 'line', value: 'c' }
    const quote = (): Entry => description({ type: 'block_quote', children: [paragraph(text('*q*'))] })
    expect(write(list(term(soft, text('*a*')), b(), comment, b()))[0]).toBe('::\n   \\*a*\n: \\*b*\n\n%% c\n: \\*b*\n')
    expect(write(list(quote(), b()))[0]).toBe(': > \\*q*\n: \\*b*\n')
    expect(write(list(term(text('a')), quote(), description(paragraph(soft, text('*c*'))), b()))[0])
      .toBe(':: a\n: > \\*q*\n:\n  \\*c*\n: \\*b*\n')
  })

  it('keeps the text behind a blank line in a description that the list takes', () => {
    expect(write(list(term(text('a')), b(), description(paragraph(soft, soft, text('*c*'))), term(text('*d*')))))
      .toEqual([':: a\n: \\*b*\n:\n\n  \\*c*\n:: \\*d*\n', ['/0/2', '/0/2/0/1']])
  })

  it('leaves out the soft breaks at the end of an entry', () => {
    expect(write(list(description(paragraph(text('b'), soft, soft)), term(text('*c*')))))
      .toEqual([': b\n:: \\*c*\n', ['/0', '/0/0/0/2']])
    expect(write(list(term(text('a')), description(paragraph(soft, soft)), term(text('*c*'))))[0]).toBe(':: a\n:\n:: \\*c*\n')
  })

  it('stays whole behind a paragraph without children, which is left out', () => {
    expect(write(list(term(text('a')), description(paragraph(), paragraph(text('b'))), term(text('*c*')))))
      .toEqual([':: a\n: b\n:: \\*c*\n', ['/0/1/0']])
    expect(write(list(term(text('a')), description(paragraph(text('b')), paragraph()), description(paragraph(soft)), term(text('*c*'))))[0])
      .toBe(':: a\n: b\n:\n:: \\*c*\n')
  })

  it('reads the attributes of a description as a line', () => {
    const attributed: Block = { type: 'paragraph', attrs: { id: 'b' }, children: [text('*c*')] }
    expect(write(list(term(soft, text('a')), b(), description(attributed))))
      .toEqual(['::\n   a\n: \\*b*\n: {#b}\n  \\*c*\n', ['/0']])
  })

  it('reads a run of empty descriptions into one paragraph', () => {
    const [source, losses] = write(list(term(text('a')), b(), ...Array.from({ length: 4000 }, () => description())))
    expect(source).toBe(`:: a\n: \\*b*\n${':\n'.repeat(4000)}`)
    expect(losses).toHaveLength(4000)
  })

  it('keeps every text of a long list', () => {
    const count = 2000
    const entries = Array.from({ length: count }, () => b())
    const [source, losses] = write(list(term(text('a')), description(paragraph(soft)), ...entries))
    expect(source).toBe(`:: a\n:\n${': \\*b*\n'.repeat(count)}`)
    expect(losses).toHaveLength(count + 2)
  })
})

it('keeps the text behind a soft break that starts a paragraph', () => {
  expect(write(paragraph(soft, text('*a*')))).toEqual(['\n\\*a*\n', ['/0/0']])
  expect(write({ type: 'block_quote', children: [paragraph(soft, soft, text('*a*'))] })[0]).toBe('>\n>\n> \\*a*\n')
})
