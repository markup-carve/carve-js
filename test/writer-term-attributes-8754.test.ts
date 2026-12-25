import { describe, expect, it } from 'vitest'
import type { CommentNode, DefinitionDescriptionNode, DefinitionListNode, DefinitionTermNode, DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const attrs = { id: 'm', classes: ['c'] }
const term = (value: string, more: Partial<DefinitionTermNode> = {}): DefinitionTermNode =>
  ({ type: 'definition_term', children: value === '' ? [] : [{ type: 'text', value }], ...more })
const description = (value: string, ...more: DefinitionDescriptionNode['children']): DefinitionDescriptionNode =>
  ({ type: 'definition_description', children: [{ type: 'paragraph', children: [{ type: 'text', value }] }, ...more] })
const list = (...children: Entry[]): DefinitionListNode => ({ type: 'definition_list', children })
const comment: CommentNode = { type: 'comment', form: 'line', value: 'z' }

function written(...children: DocumentNode['children']): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
  return [source, diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

describe('C2-W-117: the attributes of a term below another entry are left out and reported once (carve#8754)', () => {
  it.each<[string, Partial<DefinitionTermNode>, string]>([
    ['attributes', { attrs }, 'attrs'], ['a language', { lang: 'de' }, 'lang'], ['a direction', { dir: 'rtl' }, 'dir'],
  ])('%s behind a description', (_name, more, field) => {
    expect(written(list(term('t'), description('x'), term('u', more), description('y')))).toEqual(
      [':: t\n: x\n:: u\n: y\n', [`field-unspellable /children/0/children/2/${field}`]])
  })

  it('behind a term, in a quote', () => {
    expect(written({ type: 'block_quote', children: [list(term('t'), term('u', { attrs }), description('y'))] })).toEqual(
      ['> :: t\n> :: u\n> : y\n', ['field-unspellable /children/0/children/0/children/1/attrs']])
  })

  it('behind a comment', () => {
    expect(written(list(term('t'), description('x'), comment, term('u', { attrs }), description('y')))).toEqual(
      [':: t\n: x\n\n%% z\n:: u\n: y\n', ['structure-unspellable /children/0/children/2', 'field-unspellable /children/0/children/3/attrs']])
  })

  it('behind a nested list, whose first term keeps its line', () => {
    const nested = list(term('i', { attrs: { id: 'i' } }), description('j'))
    expect(written(list(term('t'), description('x', nested), term('u', { attrs })))).toEqual(
      [':: t\n: x\n\n  {#i}\n  :: i\n  : j\n:: u\n',
        ['field-unspellable /children/0/children/1/children/1/children/0/attrs', 'field-unspellable /children/0/children/2/attrs']])
  })

  it('the term that opens the list keeps its line above the list', () => {
    expect(written(list(term('t', { attrs }), description('x')))).toEqual(
      ['{#m .c}\n:: t\n: x\n', ['field-unspellable /children/0/children/0/attrs']])
    expect(written(list(term(''), term('u', { attrs }), description('y')))[0]).toBe('{#m .c}\n:: u\n: y\n')
  })

  it('the same term object again further down takes no line', () => {
    const shared = term('t', { attrs })
    expect(written(list(shared, description('x'), shared))[0]).toBe('{#m .c}\n:: t\n: x\n:: t\n')
  })
})
