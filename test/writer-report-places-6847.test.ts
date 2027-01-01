import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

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
