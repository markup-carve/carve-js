import { expect, it } from 'vitest'
import { type DocumentNode, type Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

function write(children: Inline[]): { source: string; losses: string[] } {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0',
    children: [{ type: 'paragraph', children }] }
  const result = writeWithDiagnostics(tree)
  return { source: result.source, losses: result.diagnostics.map(item => `${item.code} ${item.path ?? ''}`) }
}

it('C2-W-011: empty attributed code loses its attributes and value before another empty code', () => {
  const nodes: Inline[] = [{ type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '``{.c}``\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
  ] })
})

it('repeated attribute spelling belongs to the later empty code', () => {
  const nodes: Inline[] = [{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }]
  expect(write(nodes)).toEqual({ source: '``{.c}``{.c}\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
  ] })
})

it('C2-W-011: three empty code nodes retain every original loss path', () => {
  const nodes: Inline[] = [{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '``{.c}``{.c}``\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
    'structure-unspellable /children/0/children/2',
  ] })
})

it('C2-W-011: an omitted empty text sibling loses its structure before a code run', () => {
  const nodes: Inline[] = [{ type: 'text', value: '' },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '``{.c}``{.c}``\n', losses: [
    'structure-unspellable /children/0/children/0',
    'field-unspellable /children/0/children/1/value',
    'field-unspellable /children/0/children/1/attrs',
    'structure-unspellable /children/0/children/2',
    'structure-unspellable /children/0/children/3',
  ] })
})

it('earlier matching attributes do not preserve a later empty code attribute', () => {
  const nodes: Inline[] = [{ type: 'code', value: 'a', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }]
  expect(write(nodes)).toEqual({ source: '`a`{.c}``{.c}``{.c}\n', losses: [
    'field-unspellable /children/0/children/1/value',
    'field-unspellable /children/0/children/1/attrs',
    'structure-unspellable /children/0/children/2',
  ] })
})

it('C2-W-011: each empty code node after attributed nonempty code loses its boundary', () => {
  const nodes: Inline[] = [{ type: 'code', value: 'a', attrs: { classes: ['c'] } },
    { type: 'code', value: '' }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '`a`{.c}``\n', losses: [
    'structure-unspellable /children/0/children/1',
    'structure-unspellable /children/0/children/2',
  ] })
})

it('does not lose an empty code node shifted by an omitted text sibling', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }, { type: 'code', value: '' }] },
  ] }
  const result = writeWithDiagnostics(tree)
  expect(result.source).toBe('``\n')
  expect(result.diagnostics.map(item => `${item.code} ${item.path ?? ''}`)).toEqual([
    'structure-unspellable /children/0/children/0',
  ])
})
