import { expect, it } from 'vitest'
import { parse, writeWithDiagnostics, type DocumentNode, type Node } from '../src/index.ts'

it('keeps underline nodes when mixed text openers fill the inline cap', () => {
  const children: Node[] = []
  for (let at = 0; at < 201; at++) {
    children.push({ type: 'underline', children: [{ type: 'text', value: 'r' }] } as Node)
    children.push({ type: 'text', value: '{=x}{_y} ' } as Node)
  }
  const tree = { astVersion: '3.0', type: 'document', children: [{ type: 'paragraph', children }] } as DocumentNode
  const result = writeWithDiagnostics(tree)
  expect(result.diagnostics).toEqual([])
  const paragraph = parse(result.source).children[0]
  expect(paragraph?.type).toBe('paragraph')
  if (paragraph?.type === 'paragraph') {
    expect(paragraph.children.filter((node) => node.type === 'underline')).toHaveLength(201)
  }
})
