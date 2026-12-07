import { describe, expect, it } from 'vitest'
import { CarveTreeError, decodeTree, migrateTree, parse, render, validateTree, write } from '../public/index.ts'

const contract2 = {
  type: 'document', astVersion: '2.0',
  extensions: [{ name: 'carve.identity', version: '1', required: false, slots: [] }],
  children: [{ type: 'paragraph', data: { 'carve.identity': { id: 'p-17' } }, children: [{ type: 'text', value: 'First.' }] }],
}

function refusal(value: unknown): string | null {
  try {
    validateTree(value)
    return null
  } catch (error) {
    if (!(error instanceof CarveTreeError)) throw error
    return error.path
  }
}

describe('AST 3.0 node id (C2-A-224 to C2-A-230)', () => {
  it('C2-A-008: a parse writes 3.0 and no id', () => {
    const tree = parse('a\n')
    expect(tree.astVersion).toBe('3.0')
    expect(JSON.stringify(tree)).not.toContain('"id"')
  })

  it('C2-A-018: a 3.0 reader refuses a tree of major version 2', () => {
    expect(() => decodeTree(JSON.stringify(contract2))).toThrow(CarveTreeError)
    expect(refusal({ type: 'document', astVersion: '2.0', children: [] })).toBe('/astVersion')
  })

  it('C2-A-224: carve.identity is a reserved declaration name in every version', () => {
    for (const version of ['1', '2']) {
      expect(refusal({ type: 'document', astVersion: '3.0', children: [],
        extensions: [{ name: 'carve.identity', version, required: false, slots: [] }] })).toBe('/extensions')
    }
  })

  it('C2-A-224: id is a common field of every node, including slots of other fields', () => {
    const tree = parse('| a |\n\n- x\n')
    tree.id = 'root'
    const table = tree.children[0]!
    if (table.type !== 'table') throw new Error('expected a table')
    table.columns[0]!.id = 'column'
    expect(() => validateTree(tree)).not.toThrow()
    expect(refusal({ ...parse('a'), children: [{ type: 'paragraph', id: 7, children: [] }] })).toBe('/children/0/id')
  })

  it('C2-A-225: the second id in walk order is refused at its id path', () => {
    const tree = parse('a\n\nb\n')
    tree.children[1]!.id = 'x'
    tree.id = 'x'
    expect(refusal(tree)).toBe('/children/1/id')
  })

  it('C2-A-228: HTML and the writer ignore ids, equality does not', () => {
    const plain = parse('= Title\n\nBody.\n', { positions: false })
    const tree = structuredClone(plain)
    tree.children[0]!.id = 'h-1'
    expect(render(tree)).toBe(render(plain))
    expect(write(tree)).toBe(write(plain))
    expect(tree.children[0]!.id).toBe('h-1')
  })

  it('C2-A-229, C2-A-230: migration moves the id and is idempotent', () => {
    const migrated = migrateTree(contract2)
    expect(migrated.tree).toEqual({ type: 'document', astVersion: '3.0',
      children: [{ type: 'paragraph', id: 'p-17', children: [{ type: 'text', value: 'First.' }] }] })
    expect(migrated.diagnostics).toEqual([])
    expect(migrateTree(migrated.tree).tree).toBe(migrated.tree)
    expect(contract2.children[0]!.data).toEqual({ 'carve.identity': { id: 'p-17' } })
  })

  it('C2-A-229: metadata fields named like node-only opaque keys still migrate their nodes', () => {
    for (const key of ['data', 'attrs', 'props', 'pos', 'segments', 'payload', 'resources', 'extensions']) {
      for (let variant = 0; variant < 128; variant++) {
        const id = `id-${key}-${variant}`
        const value = `${key}-${variant}`
        const source = {
          type: 'document', astVersion: '2.0',
          extensions: [{ name: 'carve.identity', version: '1', required: false, slots: [] }],
          metadata: { fields: { [key]: { kind: 'inlines', value: [
            { type: 'text', value, data: { 'carve.identity': { id } } },
          ] } } }, children: [],
        }
        const result = migrateTree(source)
        expect(result.diagnostics).toEqual([])
        expect(result.tree).toEqual({ type: 'document', astVersion: '3.0',
          metadata: { fields: { [key]: { kind: 'inlines', value: [
            { type: 'text', value, id },
          ] } } }, children: [],
        })
        expect(() => validateTree(result.tree)).not.toThrow()
      }
    }
  })
})
