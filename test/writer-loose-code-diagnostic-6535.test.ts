import { expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'

const codePath = '/children/0/children/0/children/0/children/3/value'

function looseList(value: string): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{
    type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose', children: [{
      type: 'list_item', children: [{ type: 'paragraph', children: [
        { type: 'text', value: 'a' }, { type: 'soft_break' }, { type: 'text', value: '1. ' },
        { type: 'code', value },
      ] }],
    }],
  }] }
}

it('reports only the unspellable list spacing when multiline code reads back unchanged', () => {
  const tree = looseList('x\n2. y')
  const output = writeWithDiagnostics(tree)
  expect(output.source).toBe('- a\n  1\\. `x\n  2. y`\n')
  expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/spacing'],
  ])
  const list = parse(output.source).children[0]
  expect(list?.type).toBe('list')
  if (list?.type !== 'list') return
  const paragraph = list.children[0]?.children[0]
  expect(paragraph?.type).toBe('paragraph')
  if (paragraph?.type !== 'paragraph') return
  expect(paragraph.children[3]).toMatchObject({ type: 'code', value: 'x\n2. y' })
})

it('retains the code-value loss when a line feed really cannot read back', () => {
  const output = writeWithDiagnostics(looseList('x\n1. '))
  expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/spacing'], ['field-unspellable', codePath],
  ])
})
