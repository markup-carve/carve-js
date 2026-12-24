// carve#8696: without a registration a reader applies the AST schema, and no rule of the catalog.
import { describe, expect, it } from 'vitest'
import { details, tabs } from '../public/extensions.ts'
import { validateTree } from '../public/index.ts'
import { CarveTreeError } from '../src/tree-error.ts'

const TEXT = [{ type: 'text', value: 'x' }]
const BLOCKS = [{ type: 'paragraph', children: TEXT }]
const DECLARED = [
  { name: 'carve.details', version: '1', required: false, slots: ['title', 'body'] },
  { name: 'carve.tab', version: '1', required: false, slots: ['title', 'body'] },
  { name: 'carve.tabs', version: '1', required: false, slots: ['tabs'] },
]
const REGISTERED = [...details().extensions, ...tabs().extensions]

type Fields = Record<string, unknown>

const node = (name: string, fields: Fields): Fields =>
  ({ type: 'block_extension', name, version: '1', children: [], fallback: BLOCKS, ...fields })
const tab = (fields: Fields = {}): Fields => node('carve.tab', { slots: { title: TEXT, body: BLOCKS }, ...fields })
const tabGroup = (fields: Fields = {}): Fields => node('carve.tabs', { slots: { tabs: [tab()] }, ...fields })

function refusal(child: Fields, extensions = REGISTERED.slice(0, 0)): [string, string] | null {
  try {
    validateTree({ type: 'document', astVersion: '3.0', extensions: DECLARED, children: [child] }, { extensions })
  } catch (error) {
    if (error instanceof CarveTreeError) return [error.path, error.reason]
    throw error
  }
  return null
}

describe('a reader that does not know the extension', () => {
  it.each<[string, Fields]>([
    ['carve.details without its body', node('carve.details', {})],
    ['an unknown prop on carve.details', node('carve.details', { slots: { body: BLOCKS }, props: { zz: 'x' } })],
    ['carve.tab outside carve.tabs', tab()],
    ['carve.tab in a slot of another extension', node('carve.details', { slots: { body: [tab()] } })],
    ['a whole carve.tabs', tabGroup()],
  ])('accepts %s', (_name, child) => { expect(refusal(child)).toBeNull() })

  it('refuses the same nodes once the extension is registered', () => {
    expect(refusal(node('carve.details', {}), REGISTERED)).toEqual(['/children/0', 'invalid-extension'])
    expect(refusal(tab(), REGISTERED)).toEqual(['/children/0', 'invalid-extension'])
  })
})

describe('the AST schema of carve.tabs and carve.tab', () => {
  it.each<[string, Fields, string, string]>([
    ['no tabs slot', node('carve.tabs', {}), '', 'invalid-extension'],
    ['no tab', tabGroup({ slots: { tabs: [] } }), '/slots/tabs', 'invalid-extension'],
    ['another extension as a tab', tabGroup({ slots: { tabs: [node('carve.details', { slots: { body: BLOCKS } })] } }),
      '/slots/tabs/0', 'invalid-extension'],
    ['a tab without its body', tabGroup({ slots: { tabs: [tab({ slots: { title: TEXT } })] } }), '/slots/tabs/0', 'invalid-extension'],
    ['a prop', tabGroup({ props: { a: 1 } }), '/props/a', 'invalid-extension'],
    ['children', tabGroup({ children: BLOCKS }), '/children', 'invalid-extension'],
    ['inline content in a tab body', tab({ slots: { body: TEXT } }), '/slots/body/0', 'misplaced-node'],
    ['a fence source', tabGroup({ source: { form: 'fence', name: 'tabs', body: 'x' } }), '/source/form', 'invalid-value'],
    ['the source name of another opener', tab({ source: { form: 'div', name: 'zz', body: 'x' } }), '/source/name', 'invalid-value'],
  ])('refuses %s', (_name, child, path, reason) => {
    expect(refusal(child)).toEqual([`/children/0${path}`, reason])
  })
})

describe('C2-A-170: a registration cannot weaken the AST schema', () => {
  it.each(['1', '2'])('a definition of version %s without slots', (version) => {
    const own = { name: 'carve.tabs', version, props: {}, slots: {} }
    expect(refusal(node('carve.tabs', {}), [own])).toEqual(['/children/0', 'invalid-extension'])
  })

  it('a changed copy of the standard definition', () => {
    const [, group] = tabs().extensions
    const slot = group!.slots['tabs'] as { minItems?: number }
    slot.minItems = 0
    expect(refusal(tabGroup({ slots: { tabs: [] } }))).toEqual(['/children/0/slots/tabs', 'invalid-extension'])
    slot.minItems = 1
  })
})

describe('C2-A-058: an empty optional field', () => {
  it.each(['slots', 'props', 'payload', 'resourceIds'])('%s', (field) => {
    const child = node('carve.details', { slots: { body: BLOCKS }, [field]: field === 'slots' || field === 'props' ? {} : [] })
    for (const extensions of [undefined, REGISTERED]) {
      expect(refusal(child, extensions)).toEqual([`/children/0/${field}`, 'invalid-extension'])
    }
  })
})
