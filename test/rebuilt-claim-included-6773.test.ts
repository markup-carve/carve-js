// C2-T-020: a finding on a block that a transform rebuilt with a copy of its position names the included file, as it does
// for a node of the parser (carve-js#6773).
import { describe, expect, it } from 'vitest'
import { type BlockExtensionNode } from '../src/ast.ts'
import { type ExtensionDefinition, parseWithDiagnostics } from '../src/index.ts'

const pane: ExtensionDefinition = { name: 'x.pane', version: '1', parent: { name: 'x.panes', slot: 'panes' }, props: {},
  children: 'none', slots: { body: { kind: 'block' } } }
const panes: ExtensionDefinition = { name: 'x.panes', version: '1', matcher: { form: 'div', name: 'panes' }, props: {},
  children: 'none', slots: { panes: { kind: 'block_extension', name: 'x.pane', minItems: 1 } },
  transform: (claim) => {
    if (claim.form !== 'div') return null
    const built = claim.body.map((node): BlockExtensionNode => ({ type: 'block_extension', name: 'x.pane', version: '1',
      children: [], slots: { body: node.type === 'div' ? node.children : [] }, fallback: [],
      source: { form: 'div', name: 'pane', body: 'x' }, ...(node.pos === undefined ? {} : { pos: { ...node.pos } }) }))
    // A pane of its own that names no source takes no finding.
    const last = built.at(-1)
    if (last !== undefined) {
      const { source: _source, ...unsourced } = last
      built.push({ ...unsourced, slots: { body: [] } })
    }
    return { type: 'block_extension', name: 'x.panes', version: '1', children: [], slots: { panes: built }, fallback: [] }
  } }

const text = '::::panes\n:::pane!\nx\n:::\n::::\n'
const places = (source: string, included = text) => parseWithDiagnostics(source, { positions: true, extensions: [pane, panes],
  includes: { resolver: () => ({ id: 'a.crv', text: included }) } }).diagnostics
  .map(({ code, path, file, range }) => [code, path, file, range?.startOffset])

describe('a finding on a block that an extension rebuilt', () => {
  it.each([
    [text, text, [['fence-title-syntax', '/children/0/slots/panes/0', undefined, 17]]],
    ['p\n\n{{ a.crv }}\n', text, [['fence-title-syntax', '/children/1/children/0/slots/panes/0', 'a.crv', 17]]],
    ['{{ a.crv @lines:2-6 }}\n', `é\n${text}`, [['fence-title-syntax', '/children/0/children/0/slots/panes/0', 'a.crv', 20]]],
    [`${text}\n{{ a.crv }}\n\n{{ a.crv }}\n`, text, [
      ['fence-title-syntax', '/children/0/slots/panes/0', undefined, 17],
      ['fence-title-syntax', '/children/1/children/0/slots/panes/0', 'a.crv', 17],
      ['fence-title-syntax', '/children/2/children/0/slots/panes/0', 'a.crv', 17]]],
    ['{{ a.crv }}\n', '> ::::panes\n> :::pane!\n> x\n> :::\n> :::pane!\n> y\n> :::\n> ::::\n', [
      ['fence-title-syntax', '/children/0/children/0/children/0/slots/panes/0', 'a.crv', 21],
      ['fence-title-syntax', '/children/0/children/0/children/0/slots/panes/1', 'a.crv', 42]]],
  ])('is placed for %j', (source, included, expected) => {
    expect(places(source, included)).toEqual(expected)
  })
})
