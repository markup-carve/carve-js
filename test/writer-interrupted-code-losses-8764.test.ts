import { describe, expect, it } from 'vitest'
import { type BlockQuoteNode, type DocumentNode, type ParagraphNode, parse, type TableNode, writeWithDiagnostics } from '../src/index.ts'

const TABLE = '{table}\n```csv\nA,B\n1,"b\nc"\n```\n'
const CELL = 'children/1/children/0/children/1/children/0/children/0/value'

type Block = BlockQuoteNode['children'][number]

const written = (...children: Block[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })
const quote = (...children: Block[]): BlockQuoteNode => ({ type: 'block_quote', children })
// A blank line ends a math span. In a code span it is written as spaces (carve#8806).
const math = (value = 'a\n\nb'): ParagraphNode => ({ type: 'paragraph', children: [{ type: 'math', display: false, value }] })
const paragraph = (value: string): ParagraphNode => ({ type: 'paragraph', children: [{ type: 'text', value }] })

function table(value: string, first = '1'): TableNode {
  const node = parse(TABLE.replace('1,', `${first},`)).children[0]
  const body = node?.type === 'table' ? node.children[1] : undefined
  const row = body?.type === 'table_body' ? body.children[0] : undefined
  const content = row?.type === 'table_row' ? row.children[1]?.children[0] : undefined
  if (node?.type !== 'table' || content?.type !== 'cell_paragraph') throw new Error('no cell')
  content.children = [{ type: 'text', value }]
  return node
}

function losses(document: DocumentNode): string[] {
  return writeWithDiagnostics(document).diagnostics.map((entry) => `${entry.code} ${entry.path}`)
}

// C2-B-218: a parse never holds these values.
const CHANGED = [['U+0000', 'b\n\0'], ['U+0000 without a line feed', 'b\0'], ['a CR LF', 'b\r\nc'], ['a surrogate', 'b\uD800']] as const

describe('carve#8764: a value beside a math span over blank lines, in a quote', () => {
  it.each(CHANGED)('is reported in a quote with a math span of its own: %s', (_, value) => {
    expect(losses(written(quote(math(), quote(math(), table(value)))))).toEqual([
      'structure-unspellable /children/0/children/0/children/0',
      'structure-unspellable /children/0/children/1/children/0/children/0',
      `field-unspellable /children/0/children/1/children/1/${CELL}`,
    ])
  })

  it.each(CHANGED)('is reported at the cell and not at its table: %s', (_, value) => {
    expect(losses(written(quote(math(), table(value))))).toEqual([
      'structure-unspellable /children/0/children/0/children/0',
      `field-unspellable /children/0/children/1/${CELL}`,
    ])
  })

  it('is reported in a paragraph', () => {
    expect(losses(written(quote(math(), quote(math(), paragraph('b\0c')))))).toEqual([
      'structure-unspellable /children/0/children/0/children/0',
      'structure-unspellable /children/0/children/1/children/0/children/0',
      'field-unspellable /children/0/children/1/children/1/children/0/value',
    ])
  })

  it('is not named where its table is lost as a whole', () => {
    const found = losses(written(quote(math('a\n\n```\n\nb'), table('b\0'))))
    expect(found).toEqual([
      'structure-unspellable /children/0/children/0/children/0',
      'structure-unspellable /children/0/children/1',
    ])
  })

  it('is reported where the source holds another table with the same cells', () => {
    const body = table('b')
    const taken = { ...body, children: body.children.slice(1) }
    const holder = math('a\n\nz\n\n|= 1 |= b |\n\n```\n\nb')
    expect(losses(written(quote(holder, taken)))).toContain('structure-unspellable /children/0/children/1')
  })

  it('leaves out a node that only the write without the math span loses', () => {
    const children: ParagraphNode['children'] = [
      { type: 'comment', form: 'line', value: 'c' }, { type: 'math', display: false, value: 'a\n\nb' }, { type: 'strong', children: [{ type: 'text', value: 'hi' }] },
    ]
    expect(losses(written({ type: 'paragraph', children }))).toEqual([
      'structure-unspellable /children/0/children/0',
      'structure-unspellable /children/0/children/1',
    ])
  })

  it('leaves out a table that reads back between two math spans', () => {
    const document = written(paragraph('p'), quote(quote(math(), table('b c', ' 1'), math())))
    expect(losses(document)).toEqual([
      'structure-unspellable /children/1/children/0/children/0/children/0',
      'structure-unspellable /children/1/children/0/children/2/children/0',
    ])
  })
})

// C2-B-010: a lone CR is no line end, so the cell reads back as it stands.
describe('a data table cell with a lone CR beside another loss', () => {
  it.each(['x\ry\nz', 'b\n\rc', '\rb\nc', 'b\r\rc\n'])('reads back, so it is not reported: %j', (value) => {
    const document = written(math(), quote(table(value)))
    const { source, diagnostics } = writeWithDiagnostics(document)
    expect(JSON.stringify(parse(source))).toContain(JSON.stringify(value))
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0'])
  })
})

it('tells data tables apart by the blanks of their cells', () => {
  for (const [first, last] of [[' 1', '1'], ['1', ' 1']]) {
    expect(losses(written(table('b\nc', first), math('a\n\n```\n\nb'), table('b\nc', last)))).toEqual([
      'structure-unspellable /children/1/children/0',
      'structure-unspellable /children/2',
      `field-unspellable /children/2/${CELL}`,
    ])
  }
})
