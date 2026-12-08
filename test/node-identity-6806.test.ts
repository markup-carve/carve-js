import { describe, expect, it } from 'vitest'
import { applyPatch, CarvePatchError, CarveTreeError, createEditorSession, decodeTree, encodeTree, parse, render,
  validateTree, write } from '../public/index.ts'

describe('host node identity', () => {
  it('checks shape, version, and duplicate ids in structural order', () => {
    const tree = parse('First.\n\nSecond.')
    tree.children[0]!.id = 'p-17'
    tree.children[1]!.id = 'p-17'
    expect(() => validateTree(tree)).toThrow(CarveTreeError)
    try { validateTree(tree) } catch (error) {
      expect((error as CarveTreeError).path).toBe('/children/1/id')
    }
    tree.children[1]!.id = ''
    expect(() => validateTree(tree)).toThrowError(/nonempty string/)
    tree.children[1]!.id = 'p-18'
    expect(() => validateTree(tree)).not.toThrow()
    expect(decodeTree(encodeTree(tree))).toEqual(tree)
    expect(() => applyPatch(tree, [{ op: 'copy', from: '/children/0', path: '/children/-' }])).toThrow(CarvePatchError)
  })

  it('keeps moved and edited nodes through patches without changing render or writer output', () => {
    const tree = parse('First.\n\nSecond.', { positions: false })
    tree.children[0]!.id = 'p-17'
    const moved = applyPatch(tree, [{ op: 'move', from: '/children/0', path: '/children/1' }])
    expect(moved.children[1]!.id).toBe('p-17')
    expect(tree.children[0]!.id).toBe('p-17')
    expect(render(tree)).toBe(render(parse('First.\n\nSecond.')))
    expect(write(tree)).toBe(write(parse('First.\n\nSecond.', { positions: false })))
  })

  it('carries host ids through a sibling insertion in an editor session', () => {
    const source = 'First.\n\nSecond.'
    const initial = createEditorSession(source).snapshot().tree
    const prior = structuredClone(initial)
    prior.children[1]!.id = 'second'
    const session = createEditorSession(source, {}, prior)
    expect(Object.isFrozen(prior.children[1])).toBe(false)
    expect(session.snapshot().tree.children[1]!.id).toBe('second')
    const updated = session.update([{ from: 0, to: 0, insert: 'New.\n\n' }])
    expect(updated.tree.children[2]!.id).toBe('second')
    expect(updated.tree.children[1]!.id).toBeUndefined()
    expect(parse(source).children.some(child => child.id !== undefined)).toBe(false)
  })

  it('keeps a nested node when a sibling is inserted inside its container', () => {
    const source = '> First.\n>\n> Second.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const quote = prior.children[0]!
    if (quote.type !== 'block_quote') throw new Error('expected a quote')
    quote.children[1]!.id = 'second'
    const session = createEditorSession(source, {}, prior)
    const before = session.snapshot().identity.nodes.find(entry => entry.path === '/children/0/children/1')!.id
    const at = source.indexOf('> Second.')
    const update = session.update([{ from: at, to: at, insert: '> New.\n>\n' }])
    const next = update.tree.children[0]!
    if (next.type !== 'block_quote') throw new Error('expected a quote')
    expect(next.children[2]!.id).toBe('second')
    expect(update.identity.nodes.find(entry => entry.path === '/children/0/children/2')?.id).toBe(before)
  })

  it('keeps nested identities when a sibling extends the container at its end', () => {
    const source = '> First.\n>\n> Second.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const quote = prior.children[0]!
    if (quote.type !== 'block_quote') throw new Error('expected a quote')
    quote.children[1]!.id = 'second'
    const session = createEditorSession(source, {}, prior)
    const before = session.snapshot().identity.nodes.find(entry => entry.path === '/children/0/children/1')!.id
    const update = session.update([{ from: source.length, to: source.length, insert: '\n>\n> Third.' }])
    const next = update.tree.children[0]!
    if (next.type !== 'block_quote') throw new Error('expected a quote')
    expect(next.children[1]!.id).toBe('second')
    expect(update.identity.nodes.find(entry => entry.path === '/children/0/children/1')?.id).toBe(before)
  })

  it('keeps a quote child when a sibling extends the container at its start', () => {
    const source = '> First.\n>\n> Second.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const quote = prior.children[0]!
    if (quote.type !== 'block_quote') throw new Error('expected a quote')
    quote.children[1]!.id = 'second'
    const session = createEditorSession(source, {}, prior)
    const update = session.update([{ from: 0, to: 0, insert: '> New.\n>\n' }])
    const next = update.tree.children[0]!
    if (next.type !== 'block_quote') throw new Error('expected a quote')
    expect(next.children[2]!.id).toBe('second')
  })

  it('keeps a quote child when a leading sibling is deleted', () => {
    const source = '> First.\n>\n> Second.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const quote = prior.children[0]!
    if (quote.type !== 'block_quote') throw new Error('expected a quote')
    quote.children[1]!.id = 'second'
    const session = createEditorSession(source, {}, prior)
    const to = source.indexOf('> Second.')
    const update = session.update([{ from: 0, to, insert: '' }])
    const next = update.tree.children[0]!
    if (next.type !== 'block_quote') throw new Error('expected a quote')
    expect(next.children[0]!.id).toBe('second')
  })

  it('keeps a quote child through edits before and at the container start', () => {
    const source = 'Intro.\n\n> First.\n>\n> Second.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const quote = prior.children[1]!
    if (quote.type !== 'block_quote') throw new Error('expected a quote')
    quote.children[1]!.id = 'second'
    const session = createEditorSession(source, {}, prior)
    const at = source.indexOf('> First.')
    const update = session.update([
      { from: 0, to: 0, insert: 'New.\n\n' },
      { from: at, to: at, insert: '> Fresh.\n>\n' },
    ])
    const next = update.tree.children[2]!
    if (next.type !== 'block_quote') throw new Error('expected a quote')
    expect(next.children[2]!.id).toBe('second')
  })

  it('keeps a quote child through multiple insertions inside the container', () => {
    const source = '> First.\n>\n> Second.\n>\n> Third.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const quote = prior.children[0]!
    if (quote.type !== 'block_quote') throw new Error('expected a quote')
    quote.children[2]!.id = 'third'
    const session = createEditorSession(source, {}, prior)
    const at = source.indexOf('> Second.')
    const update = session.update([
      { from: 0, to: 0, insert: '> New.\n>\n' },
      { from: at, to: at, insert: '> Fresh.\n>\n' },
    ])
    const next = update.tree.children[0]!
    if (next.type !== 'block_quote') throw new Error('expected a quote')
    expect(next.children[4]!.id).toBe('third')
  })

  it('keeps identity on a positionless table column after an unrelated edit', () => {
    const source = '| A | B |\n|---|---|\n| x | y |\n\nAfter.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const table = prior.children[0]!
    if (table.type !== 'table') throw new Error('expected a table')
    table.columns[0]!.id = 'first-column'
    const session = createEditorSession(source, {}, prior)
    const before = session.snapshot().identity.nodes.find(entry => entry.path === '/children/0/columns/0')!.id
    const update = session.update([{ from: source.length, to: source.length, insert: ' More.' }])
    const next = update.tree.children[0]!
    if (next.type !== 'table') throw new Error('expected a table')
    expect(next.columns[0]!.id).toBe('first-column')
    expect(update.identity.nodes.find(entry => entry.path === '/children/0/columns/0')?.id).toBe(before)
  })

  it('matches table column identities through a column insertion', () => {
    const source = '| A | B |\n|---|---|\n| x | y |'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const table = prior.children[0]!
    if (table.type !== 'table') throw new Error('expected a table')
    table.columns[0]!.id = 'a'
    table.columns[1]!.id = 'b'
    const session = createEditorSession(source, {}, prior)
    const at = source.indexOf(' | B')
    const update = session.update([{ from: at, to: at, insert: ' | C' }])
    const next = update.tree.children[0]!
    if (next.type !== 'table') throw new Error('expected a table')
    expect(next.columns.map(column => column.id)).toEqual(['a', undefined, 'b'])
  })

  it('keeps an unchanged generated table column without positioned cells', () => {
    const source = '{table}\n```csv\nA\n""\n```\n\nAfter.'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const table = prior.children[0]!
    if (table.type !== 'table') throw new Error('expected a table')
    table.columns[0]!.id = 'generated'
    const session = createEditorSession(source, {}, prior)
    const update = session.update([{ from: source.length, to: source.length, insert: ' More.' }])
    const next = update.tree.children[0]!
    if (next.type !== 'table') throw new Error('expected a table')
    expect(next.columns[0]!.id).toBe('generated')
  })

  it('accepts a prior tree with a registered required extension', () => {
    const prior = structuredClone(createEditorSession('Hi.').snapshot().tree)
    prior.extensions = [{ name: 'org.example.required', version: '1', required: true, slots: [] }]
    const extension = { name: 'org.example.required', version: '1', props: {}, slots: {} }
    expect(() => createEditorSession('Hi.', { extensions: [extension] }, prior)).not.toThrow()
  })
})
