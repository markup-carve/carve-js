// C2-W-088: a lost node, a copied source or a lost line feed never lets a text read back as markup (carve#8851).
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const code = (value: string): Inline => ({ type: 'code', value })
const citation = (raw: string): Inline =>
  ({ type: 'citation_group', raw, children: [{ type: 'citation', key: 'a', namespace: 'citation' }] })

/** The source of the paragraphs, and its losses. */
function write(...paragraphs: Inline[][]): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0',
    children: paragraphs.map((children) => ({ type: 'paragraph', children })) }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code: kind, path }) => `${kind} ${path}`)]
}

describe('a text that spells a lost node', () => {
  it('stays text beside a lost raw node', () => {
    const raw: Inline = { type: 'raw_inline', format: 'html', value: 'a<b>' }
    expect(write([code('q'), raw], [code('a'), code('<b>'), text('{=html}')])).toEqual([
      '`q``a<b>`\\{=html}\n\n`a<b>`\\{=html}\n',
      ['structure-unspellable /children/0/children/0', 'structure-unspellable /children/1/children/1'],
    ])
  })

  it('stays text beside a lost attribute', () => {
    const marked: Inline = { type: 'text', value: 'x', attrs: { keyValues: [['onclick', 'y']] } }
    expect(write([marked], [code('a'), code('b'), text('{onclick=y}')])).toEqual([
      'x\n\n`ab`\\{onclick=y}\n',
      ['field-unspellable /children/0/children/0/attrs', 'structure-unspellable /children/1/children/1'],
    ])
  })

  it('stays text where the attribute of a joined span is kept', () => {
    const marked: Inline = { type: 'code', value: 'b', attrs: { classes: ['k'] } }
    expect(write([code('a'), marked], [code('a'), code('b'), text('{.k}')])[0]).toBe('`ab`{.k}\n\n`ab`\\{.k}\n')
    expect(write([code('a'), marked], [{ type: 'code', value: 'z', attrs: { classes: ['k'] } }, text(' {.k}')])[0])
      .toBe('`ab`{.k}\n\n`z`{.k} {.k}\n')
  })
})

describe('a code span that the writer joins', () => {
  it('stays code where another text spells the same span', () => {
    const joined = [code('a'), code('b')]
    expect(write([text('`ab`')], joined)[0]).toBe('\\`ab\\`\n\n`ab`\n')
    expect(write(joined, [text('`ab`')])[0]).toBe('`ab`\n\n\\`ab\\`\n')
  })
})

describe('the place of the backslash', () => {
  it('is the opener in the text before a link', () => {
    expect(write([code('a'), code('b'), text(':n'), { type: 'link', href: 'u', children: [text('q')] }])[0]).toBe('`ab`\\:n[q](u)\n')
  })

  it('is no character of a copied source', () => {
    expect(write([citation('[@a]'), text('(u)')])).toEqual(['[@a]\\(u)\n', ['structure-unspellable /children/0/children/0']])
  })
})

describe('a text that lost its first line feed', () => {
  const FIELD = ['field-unspellable /children/0/children/0/value']
  const NODE = ['structure-unspellable /children/0/children/0']

  it.each([
    ['*h*', '\n\\*h*\n', FIELD],
    ['@h', '\n\\@h\n', FIELD],
    ['- h', '\n\n\\- h\n', NODE],
    ['= h', '\n\n\\= h\n', NODE],
    ['> h', '\n\n\\> h\n', NODE],
    [':: h', '\n\n\\:: h\n', NODE],
    ['```\nh', '\n\n\\```\nh\n', NODE],
  ])('keeps its escapes: %s', (value, source, losses) => {
    expect(write([text(`\n${value}`)])).toEqual([source, losses])
  })
})
