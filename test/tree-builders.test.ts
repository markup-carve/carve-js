import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import * as carve from '../public/index.ts'
import { type DocumentNode, encodeTree, parse, treesEqual, write, writeWithDiagnostics } from '../public/index.ts'

interface Call { builder: string, args: unknown[] }
interface BuilderCase { id: string, name: string, blocks: Call[], expected: { children: unknown[], carve: string } }

const BUILDERS = ['text', 'emphasis', 'strong', 'code', 'link', 'paragraph', 'heading', 'listItem', 'bulletList',
  'orderedList', 'table', 'codeBlock'] as const
const cases = (JSON.parse(readFileSync(new URL('../data/conformance/builders.json', import.meta.url), 'utf8')) as {
  cases: BuilderCase[]
}).cases

function evaluate(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(evaluate)
  if (value === null || typeof value !== 'object') return value
  if (!('builder' in value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, evaluate(item)]))
  const call = value as Call
  if (!(BUILDERS as readonly string[]).includes(call.builder)) throw new Error(`unknown builder ${call.builder}`)
  const builder = carve[call.builder as typeof BUILDERS[number]] as (...args: unknown[]) => unknown
  return builder(...(evaluate(call.args) as unknown[]))
}

const documentOf = (children: unknown[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children } as DocumentNode)

describe('tree builders against the shared cases (C2-T-082, C2-T-083)', () => {
  it.each(cases.map((entry) => [entry.id, entry] as const))('%s', (_id, entry) => {
    const document = documentOf(entry.blocks.map(evaluate))
    expect((JSON.parse(encodeTree(document)) as { children: unknown[] }).children).toEqual(entry.expected.children)
    const written = writeWithDiagnostics(document)
    expect(written.source).toBe(entry.expected.carve)
    expect(written.diagnostics).toEqual([])
    expect(treesEqual(parse(entry.expected.carve, { positions: false }), document)).toBe(true)
  })

  it('cover every builder of the table', () => {
    const used = new Set(JSON.stringify(cases).match(/"builder":"\w+"/g)?.map((token) => token.slice(11, -1)))
    expect([...used].sort()).toEqual([...BUILDERS].sort())
  })
})

describe('tree builders', () => {
  it('return fresh nodes and leave the given lists alone', () => {
    const items = [carve.listItem('a')]
    const list = carve.bulletList(items)
    list.children.push(carve.listItem('b'))
    expect(items).toHaveLength(1)
  })

  it('size a table of many rows without spreading them', () => {
    const rows = Array.from({ length: 200_000 }, (_, index) => index === 7 ? ['a', 'b', 'c'] : ['a'])
    expect(carve.table(rows).columns).toHaveLength(3)
  })

  it('write a built tree like a parsed one', () => {
    expect(write(documentOf([carve.heading(2, ['A ', carve.code('b')])]))).toBe('== A `b`\n')
  })
})
