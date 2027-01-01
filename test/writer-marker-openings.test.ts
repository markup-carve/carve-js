// C2-W-117, C2-W-124: a heading or term marker alone on its line reads as text, so a break in front of its content is left
// out and reported, and a heading that holds a CR alone is reported itself.
import { describe, expect, it } from 'vitest'
import { AST_VERSION, type DocumentNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../public/index.ts'

type Children = DocumentNode['children']
type Inlines = Extract<Children[number], { type: 'paragraph' }>['children']

const text = (value: string): Inlines[number] => ({ type: 'text', value })
const BREAK: Inlines[number] = { type: 'soft_break' }
const caps = (...children: Inlines): Inlines[number] => ({ type: 'small_caps', children })

function written(children: Children): { source: string, losses: string[] } {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: AST_VERSION, children })
  return { source, losses: diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`) }
}

const list = (...terms: Inlines[]): Children => [{ type: 'definition_list', children: terms.flatMap((children) => [
  { type: 'definition_term' as const, children },
  { type: 'definition_description' as const, children: [{ type: 'paragraph' as const, children: [text('c')] }] },
]) }]

describe('a break in front of the content of a term', () => {
  const TERM = '/children/0/children/0/children'

  it.each<[string, Inlines, string[]]>([
    ['one break', [BREAK, text('b')], [`structure-unspellable ${TERM}/0`]],
    ['two breaks', [BREAK, BREAK, text('b')], [`structure-unspellable ${TERM}/0`, `structure-unspellable ${TERM}/1`]],
    ['behind an empty text (CC-9524)', [text(''), BREAK, text('b')],
      [`field-unspellable ${TERM}/0/value`, `structure-unspellable ${TERM}/1`]],
    ['in small caps', [caps(BREAK), text('b')], [`structure-unspellable ${TERM}/0`]],
  ])('is left out and reported: %s', (_name, term, losses) => {
    const result = written(list(term))
    expect(result).toEqual({ source: ':: b\n: c\n', losses })
    expect(parse(result.source).children[0]?.type).toBe('definition_list')
  })

  it('leaves a later term in its list', () => {
    expect(written(list([text('a')], [BREAK, text('b')]))).toEqual({
      source: ':: a\n: c\n:: b\n: c\n', losses: ['structure-unspellable /children/0/children/2/children/0'] })
  })

  it('stays where a no-break space alone follows, which ends the line (C2-W-022)', () => {
    expect(written(list([BREAK, { type: 'non_breaking_space' }]))).toEqual({ source: '::\n   \u00a0\n: c\n', losses: [
      'structure-unspellable /children/0', `structure-unspellable ${TERM}/1`] })
  })

  it('keeps a break that has content in front of it', () => {
    expect(written(list([text('a'), BREAK, text('b')]))).toEqual({ source: ':: a\n   b\n: c\n', losses: [] })
  })
})

describe('a heading that holds a CR alone', () => {
  const heading = (...children: Inlines): Children => [{ type: 'heading', level: 2, children }]

  it('is reported beside the small caps around the CR', () => {
    expect(written(heading(caps(text('\r'))))).toEqual({ source: '== \r\n', losses: [
      'structure-unspellable /children/0', 'structure-unspellable /children/0/children/0',
      'field-unspellable /children/0/children/0/children/0/value'] })
  })

  it('is not reported with content beside the CR', () => {
    expect(written(heading(caps(text('a\r')))).losses).not.toContain('structure-unspellable /children/0')
  })
})
