import { describe, expect, it } from 'vitest'
import { codeGroup, colorSwatch, details, listTable, spoiler, tabs, tocPlacement } from '../public/extensions.ts'
import { validateTree } from '../public/index.ts'
import { CarveTreeError } from '../src/tree-error.ts'

const TEXT = [{ type: 'text', value: 'x' }]
const BLOCKS = [{ type: 'paragraph', children: TEXT }]
const extensions = [codeGroup(), colorSwatch(), details(), listTable(), spoiler(), tabs(), tocPlacement()]
  .flatMap((bundle) => bundle.extensions)

type Slots = Record<string, unknown[]> | undefined

function node(name: string, slots: Slots): Record<string, unknown> {
  return { type: 'block_extension', name, version: '1', children: [], ...(slots === undefined ? {} : { slots }), fallback: BLOCKS }
}

function tree(name: string, slots: Slots): Record<string, unknown> {
  const child = name === 'carve.colorSwatch'
    ? { type: 'paragraph', children: [{ ...node(name, slots), type: 'inline_extension', fallback: TEXT }] }
    : node(name, slots)
  const declared = extensions.map((entry) => ({ name: entry.name, version: '1', required: false, slots: Object.keys(entry.slots) }))
  return { type: 'document', astVersion: '3.0', extensions: declared, children: [child] }
}

function refusal(name: string, slots: Slots): [string, string] | null {
  try {
    validateTree(tree(name, slots), { extensions })
  } catch (error) {
    if (error instanceof CarveTreeError) return [error.path, error.reason]
    throw error
  }
  return null
}

describe('C2-X-038, C2-X-046: a registered extension node without a required slot (carve#8679)', () => {
  it.each<[string, Slots, string]>([
    ['carve.colorSwatch', undefined, '/children/0/children/0'],
    ['carve.details', undefined, '/children/0'],
    ['carve.details', { title: TEXT }, '/children/0'],
    ['carve.spoilerBlock', { title: TEXT }, '/children/0'],
    ['carve.listTable', undefined, '/children/0'],
    ['carve.listTable', { caption: TEXT }, '/children/0'],
    ['carve.codeGroup', undefined, '/children/0'],
    ['carve.tocPlacement', { body: [] }, '/children/0'],
    ['carve.tabs', undefined, '/children/0'],
    ['carve.tabs', { tabs: [node('carve.tab', { title: TEXT })] }, '/children/0/slots/tabs/0'],
    ['carve.tabs', { tabs: [node('carve.tab', undefined)] }, '/children/0/slots/tabs/0'],
    ['carve.details', {}, '/children/0/slots'],
    ['carve.listTable', { rows: [] }, '/children/0/slots/rows'],
  ])('%s with the slots %j is refused at %s %s', (name, slots, path) => {
    expect(refusal(name, slots)).toEqual([path, 'invalid-extension'])
  })

  it('an empty required slot is accepted', () => {
    expect(refusal('carve.details', { body: [] })).toBeNull()
    expect(refusal('carve.colorSwatch', { value: [] })).toBeNull()
  })

  it('another version than the registered one is accepted (C2-X-004)', () => {
    const other = { ...tree('carve.details', undefined), extensions: [{ name: 'carve.details', version: '2', required: false, slots: [] }],
      children: [{ ...node('carve.details', undefined), version: '2' }] }
    expect(() => { validateTree(other, { extensions }) }).not.toThrow()
  })

  it('an extension that is not registered is accepted', () => {
    expect(() => { validateTree(tree('carve.colorSwatch', undefined)) }).not.toThrow()
    expect(() => { validateTree(tree('carve.details', { title: TEXT })) }).not.toThrow()
  })
})
