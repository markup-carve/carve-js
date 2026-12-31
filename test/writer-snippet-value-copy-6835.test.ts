// carve-js#6835: a snippet value is written on one line. A line break in it is reported at the break, not at the definition.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

const doc = (children: unknown[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children } as DocumentNode)
const text = (value: string): unknown => ({ type: 'text', value })
const written = (document: DocumentNode): [string, string[]] => {
  const output = writeWithDiagnostics(document)
  return [output.source, output.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

describe('carve-js#6835: a snippet value on one line', () => {
  it('C2-W-002: writes a brace of a split text as for the joined text', () => {
    const tree = doc([{ type: 'paragraph', children: [{ type: 'underline', children: [text('b{a'), text('b')] }] }])
    expect(written(tree)).toEqual(['{_b\\{ab_}\n', []])
  })

  it('C2-W-159: reports the break and the small caps once each', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [text('a'), { type: 'hard_break' },
      { type: 'small_caps', children: [text('b')] }] }])
    expect(written(tree)).toEqual(['{$v}: a b\n', [
      'structure-unspellable /children/0/children/1', 'structure-unspellable /children/0/children/2']])
  })

  it('C2-W-151: drops the space of a break at the end of small caps, and reports both', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [{ type: 'small_caps',
      children: [text('a'), { type: 'hard_break' }] }] }])
    expect(written(tree)).toEqual(['{$v}: a\n', [
      'structure-unspellable /children/0/children/0', 'structure-unspellable /children/0/children/0/children/1']])
  })

  it('C2-W-159: writes the value again after the tree changed', () => {
    const first = text('a') as { value: string }
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [first, { type: 'soft_break' }, text('b')] }])
    expect(written(tree)[0]).toBe('{$v}: a b\n')
    first.value = 'changed'
    expect(written(tree)[0]).toBe('{$v}: changed b\n')
  })

  it('C2-W-159: keeps the space of a break before the hard break at the end', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [text('a'), { type: 'soft_break' }, { type: 'hard_break' }] }])
    expect(written(tree)[0]).toBe('{$v}: a \\\n')
  })

  it('C2-W-151: drops the spaces before small caps that are left empty', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [text('x'), { type: 'soft_break' },
      { type: 'small_caps', children: [{ type: 'hard_break' }] }, { type: 'soft_break' }] }])
    expect(written(tree)[0]).toBe('{$v}: x\n')
  })

  const soft = { type: 'soft_break' }
  const hard = { type: 'hard_break' }
  const caps = (...children: unknown[]): unknown => ({ type: 'small_caps', children })
  const strong = (...children: unknown[]): unknown => ({ type: 'strong', children })
  const ruby = (...base: unknown[]): unknown => ({ type: 'ruby', pairs: [{ type: 'ruby_pair', base, annotation: [text('r')] }] })
  const box = (fields: object): unknown => ({ type: 'inline_extension', name: 'test.box', version: '1', children: [], ...fields })
  const value = (...children: unknown[]): [string, string[]] => written({
    ...doc([{ type: 'snippet_definition', name: 'v', children }]),
    extensions: usedExtensions([{ name: 'test.box', version: '1', required: false, slots: [] }], children),
  })
  const lost = (...paths: string[]): string[] => paths.map((path) => `structure-unspellable /children/0${path && `/children/${path}`}`)

  it.each<[string, unknown[], string, string[]]>([
    ['in a pair', [strong(text('a'), soft, text('b'))], '*a b*', lost('0/children/1')],
    ['in small caps in a pair', [strong(caps(text('a'), soft, text('b')))], '*a b*', lost('0/children/0', '0/children/0/children/1')],
    ['in a pair in a ruby base', [ruby(strong(text('a'), soft, text('b')))], '*a b*(r)', lost('0', '0/pairs/0/base/0/children/1')],
    ['in the fallback of an extension', [box({ fallback: [text('a'), soft, text('b')] })], 'a b', lost('0', '0/fallback/1')],
    ['twice', [text('a'), soft, soft, text('b')], 'a  b', lost('1', '2')],
    ['before an empty text', [text('a'), hard, text('')], 'a\\', lost('2')],
    ['before a blank', [text('a'), hard, text(' ')], 'a\\', []],
  ])('C2-W-159, C2-W-124: a break %s', (_name, children, source, losses) => {
    expect(value(...children)).toEqual([`{$v}: ${source}\n`, losses])
  })

  it('reports no break of a fallback that is not written', () => {
    expect(value(box({ fallback: [text('a'), soft], source: { form: 'inline', name: 'box', body: 'q' } }))).toEqual(['{$v}: :box[q]\n', []])
  })

  it('C2-B-236: reports the definition where it has no value left', () => {
    expect(value(soft)).toEqual(['{$v}:\n', lost('', '0')])
    expect(value(caps(soft))).toEqual(['{$v}:\n', lost('', '0', '0/children/0')])
  })

  it('C2-W-151: writes no blank at the end of small caps at the end', () => {
    expect(value(caps(text('b ')))).toEqual(['{$v}: b\n', lost('0')])
    expect(value(text('q'), soft, caps(text('b ')))).toEqual(['{$v}: q b\n', lost('1', '2')])
  })

  it('C2-W-159: writes a line feed of a text as a space and reports the text', () => {
    expect(value(text('a\nb'))).toEqual(['{$v}: a b\n', ['field-unspellable /children/0/children/0/value']])
  })

  it('C2-W-159: writes a hard break behind a line comment as a space, since the comment would take the backslash', () => {
    expect(value(text('a'), { type: 'comment', form: 'line', value: 'x' }, { type: 'hard_break' }))
      .toEqual(['{$v}: a %% x\n', ['structure-unspellable /children/0/children/2']])
  })

  it('C2-W-159: keeps the spelling of a no-break space before a soft break, which ends no line', () => {
    expect(value(text('a'), { type: 'non_breaking_space' }, { type: 'soft_break' }, text('b')))
      .toEqual(['{$v}: a\\  b\n', ['structure-unspellable /children/0/children/2']])
    expect(value({ type: 'small_caps', children: [text('a'), { type: 'non_breaking_space' }] }, { type: 'soft_break' }, text('b')))
      .toEqual(['{$v}: a\\  b\n', ['structure-unspellable /children/0/children/0', 'structure-unspellable /children/0/children/1']])
    expect(value(text('a'), { type: 'non_breaking_space' }, { type: 'soft_break' }))
      .toEqual(['{$v}: a\u00a0\n', ['structure-unspellable /children/0/children/1', 'structure-unspellable /children/0/children/2']])
  })

  it('leaves the lists and nodes of the caller alone', () => {
    const shared = [text('a\nb')]
    const paragraph = { type: 'paragraph', children: shared }
    expect(written(doc([{ type: 'snippet_definition', name: 'v', children: shared }, paragraph]))[0]).toBe('{$v}: a b\n\na\nb\n')
    expect(shared).toEqual([text('a\nb')])

    const fixed = [text('a'), { type: 'soft_break' }, text('b')]
    Object.defineProperty(fixed, 1, { writable: false })
    expect(value(...fixed)[0]).toBe('{$v}: a b\n')
    expect(written(doc([{ type: 'snippet_definition', name: 'v', children: fixed }]))[0]).toBe('{$v}: a b\n')

    const inherited: unknown = Object.assign(Object.create({ type: 'text' }), { value: 'a\nb' })
    expect(value(inherited)[0]).toBe('{$v}: a b\n')
  })

  it('writes a value with more breaks than a call takes arguments', () => {
    const breaks = Array.from({ length: 130_000 }, () => ({ type: 'soft_break' }))
    const children = [text('a')].concat(breaks)
    expect(written(doc([{ type: 'snippet_definition', name: 'v', children }]))[0]).toBe('{$v}: a\n')
    expect(children).toHaveLength(130_001)
  }, 60_000)

  it('C2-W-117: reports a carriage return that the end of the line takes', () => {
    expect(value(text('x'), { type: 'soft_break' }, text('\r'))[1]).toContain('field-unspellable /children/0/children/2/value')
  })
})
