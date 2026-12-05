import { describe, expect, it } from 'vitest'
import { applyPatch, CarvePatchError, CarveTreeError, createEditorSession, decodeTree, encodeTree, parse, render,
  validateTree, write } from '../public/index.ts'

const declaration = { name: 'carve.identity', version: '1', required: false, slots: [] }

describe('host node identity', () => {
  it('checks shape, version, and duplicate ids in structural order', () => {
    const tree = parse('First.\n\nSecond.')
    tree.extensions = [declaration]
    tree.children[0]!.data = { 'carve.identity': { id: 'p-17' } }
    tree.children[1]!.data = { 'carve.identity': { id: 'p-17' } }
    expect(() => validateTree(tree)).toThrow(CarveTreeError)
    try { validateTree(tree) } catch (error) {
      expect((error as CarveTreeError).path).toBe('/children/1/data/carve.identity/id')
    }
    tree.children[1]!.data = { 'carve.identity': { id: '' } }
    expect(() => validateTree(tree)).toThrowError(/nonempty string/)
    tree.children[1]!.data = { 'carve.identity': { id: 'p-18' } }
    expect(() => validateTree(tree)).not.toThrow()
    expect(decodeTree(encodeTree(tree))).toEqual(tree)
    expect(() => applyPatch(tree, [{ op: 'copy', from: '/children/0', path: '/children/-' }])).toThrow(CarvePatchError)
  })

  it('keeps moved and edited nodes through patches without changing render or writer output', () => {
    const tree = parse('First.\n\nSecond.', { positions: false })
    tree.extensions = [declaration]
    tree.children[0]!.data = { 'carve.identity': { id: 'p-17' } }
    const moved = applyPatch(tree, [{ op: 'move', from: '/children/0', path: '/children/1' }])
    expect(moved.children[1]!.data).toEqual({ 'carve.identity': { id: 'p-17' } })
    expect(tree.children[0]!.data).toEqual({ 'carve.identity': { id: 'p-17' } })
    expect(render(tree)).toBe(render(parse('First.\n\nSecond.')))
    expect(write(tree)).toBe(write(parse('First.\n\nSecond.', { positions: false })))
  })

  it('carries host ids through a sibling insertion in an editor session', () => {
    const source = 'First.\n\nSecond.'
    const initial = createEditorSession(source).snapshot().ast
    const prior = structuredClone(initial)
    prior.extensions = [declaration]
    prior.children[1]!.data = { 'carve.identity': { id: 'second' } }
    const session = createEditorSession(source, {}, prior)
    expect(Object.isFrozen(prior.extensions![0])).toBe(false)
    expect(Object.isFrozen(prior.children[1]!.data!['carve.identity'])).toBe(false)
    expect(session.snapshot().ast.children[1]!.data).toEqual({ 'carve.identity': { id: 'second' } })
    const updated = session.update([{ from: 0, to: 0, insert: 'New.\n\n' }])
    expect(updated.ast.children[2]!.data).toEqual({ 'carve.identity': { id: 'second' } })
    expect(updated.ast.children[1]!.data?.['carve.identity']).toBeUndefined()
    expect(parse(source).extensions).toBeUndefined()
  })
})
