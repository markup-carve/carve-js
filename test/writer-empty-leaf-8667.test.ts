// C2-W-020, C2-W-117: a leaf without content is left out, and a break or an empty text at the end of a leaf adds no line.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
const terms = (...term: Inline[]): Block => ({ type: 'definition_list', children: [
  { type: 'definition_term', children: term }, { type: 'definition_description', children: [paragraph(text('z'))] },
] })

function write(...children: Block[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code === 'structure-unspellable' ? 's' : 'f'} ${path}`)]
}

describe('a leaf without content (carve#8667)', () => {
  it('is left out as a heading', () => {
    for (const content of [[], [text('')], [text(''), text('')], [soft]]) {
      expect(write(heading(...content), paragraph(text('d')))).toEqual(['d\n', ['s /children/0']])
    }
    expect(write({ ...heading(text('')), attrs: { id: 'x' } }, paragraph(text('d')))).toEqual(['d\n', ['s /children/0']])
    expect(write({ type: 'block_quote', children: [heading(text('')), paragraph(text('d'))] })).toEqual(['> d\n', ['s /children/0/children/0']])
  })

  it('takes the list with it as the first term, also before another term', () => {
    const [first, second] = [terms(text('')), terms(text('b'))] as { children: unknown[] }[]
    const list = { type: 'definition_list', children: [...first!.children, ...second!.children] } as unknown as Block
    expect(write(list)).toEqual([': z\n:: b\n: z\n', ['s /children/0', 's /children/0/children/0']])
  })

  it('is left out as a term, which takes the list with it where it is the only one', () => {
    for (const content of [[], [text('')], [soft]]) {
      expect(write(terms(...content))).toEqual([': z\n', ['s /children/0', 's /children/0/children/0']])
    }
  })

  it('is one blank line of its own as a paragraph, whether it holds an empty text or a soft break', () => {
    for (const content of [[text('')], [text(''), text('')], [soft], [soft, text('')], [text(''), soft]]) {
      const [source, losses] = write(paragraph(text('y')), paragraph(...content), paragraph(text('d')))
      expect(source).toBe('y\n\n\n\nd\n')
      expect(losses[0]).toBe('s /children/1/children/0')
    }
    expect(write(paragraph(), paragraph(text('d')))).toEqual(['d\n', ['s /children/0']])
  })
})

describe('the end of a leaf (carve#8667)', () => {
  it('has one blank line behind an empty text after a hard break', () => {
    for (const [leaf, start] of [[heading, '= '], [paragraph, '']] as const) {
      expect(write(leaf(text('a'), hard, text('')), paragraph(text('z')))).toEqual([`${start}a\\\n\nz\n`, ['s /children/0/children/2']])
    }
    expect(write(terms(text('a'), hard, text('')))).toEqual([':: a\\\n: z\n', ['s /children/0/children/0/children/2']])
  })

  it('has one blank line behind soft breaks, and each break and text there is reported', () => {
    expect(write(paragraph(text('a'), soft, text('')), paragraph(text('z'))))
      .toEqual(['a\n\nz\n', ['s /children/0/children/1', 's /children/0/children/2']])
    expect(write(paragraph(text('a'), soft, soft), paragraph(text('z'))))
      .toEqual(['a\n\nz\n', ['s /children/0/children/1', 's /children/0/children/2']])
    expect(write(paragraph(text('a'), hard, soft), paragraph(text('z')))).toEqual(['a\\\n\nz\n', ['s /children/0/children/2']])
  })

  it('keeps the backslash of a hard break that ends a hard-break block', () => {
    const div: Block = { type: 'div', attrs: { classes: ['hardbreaks'] }, children: [paragraph(text('a'), hard, text('b'), hard, text(''))] }
    expect(write(div)).toEqual(['::: \\\na\nb\\\n:::\n', ['s /children/0/children/0/children/4']])
  })
})
