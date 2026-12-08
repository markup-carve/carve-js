import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AST_VERSION, CarveLayoutError, CarveOptionError, type DocumentNode, importDocument, ImportInputError, LAYOUT_VERSION,
  type SourceLayout, validateLayout,
} from '../public/index.ts'
import { importDocument as importAny } from '../public/formats.ts'

const root = join(import.meta.dirname, '..')

function refusal(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('the call was not refused')
}

describe('the node types of the root entry', () => {
  it('lists every generated node type and no dispatch helper', () => {
    const generated = [...readFileSync(join(root, 'src/ast-nodes.ts'), 'utf8').matchAll(/^export (?:interface|type) (\w+)/gmu)]
      .map((match) => match[1]!).filter((name) => name !== 'NodeHandlers').sort()
    const entry = readFileSync(join(root, 'public/index.ts'), 'utf8')
    const list = /export type \{([^}]*)\} from '\.\.\/src\/ast-nodes\.ts'/u.exec(entry)?.[1] ?? ''
    expect(list.split(',').map((name) => name.trim()).filter(Boolean).sort()).toEqual(generated)
    expect(entry).not.toContain('export type *')
  })

  it('ships no global type declarations', () => {
    expect(readFileSync(join(root, 'src/editor-session.ts'), 'utf8')).not.toContain('declare global')
  })
})

describe('validateLayout', () => {
  const tree = {
    type: 'document', astVersion: AST_VERSION,
    extensions: [{ name: 'x.pair', required: false, version: '1', slots: ['zeta', 'alpha'] }],
    children: [],
  } as unknown as DocumentNode
  const record = (first: string, second: string): SourceLayout => ({
    version: LAYOUT_VERSION, encoding: 'utf-8', source: 'abcdef', lineEndings: 'none', bom: false,
    nodes: [
      { path: '/children/0', startByte: 0, endByte: 6 },
      { path: `/children/0/slots/${first}/0`, startByte: 1, endByte: 2 },
      { path: `/children/0/slots/${second}/0`, startByte: 3, endByte: 4 },
    ],
  })
  const extensionTree = { ...tree, children: [{ type: 'block_extension', name: 'x.pair' }] } as unknown as DocumentNode

  it('asserts and returns nothing', () => {
    const value: unknown = record('zeta', 'alpha')
    expect(validateLayout(value)).toBeUndefined()
    expect(refusal(() => validateLayout({}))).toBeInstanceOf(CarveLayoutError)
  })

  it('orders the named slots of an extension node by its declaration when given the tree (C2-X-020)', () => {
    expect(() => validateLayout(record('zeta', 'alpha'), extensionTree)).not.toThrow()
    const error = refusal(() => validateLayout(record('alpha', 'zeta'), extensionTree))
    expect(error).toBeInstanceOf(CarveLayoutError)
    expect((error as CarveLayoutError).path).toBe('/nodes/2/path')
  })

  it('leaves two named slots unordered without the tree or a declaration', () => {
    expect(() => validateLayout(record('alpha', 'zeta'))).not.toThrow()
    expect(() => validateLayout(record('zeta', 'alpha'))).not.toThrow()
    expect(() => validateLayout(record('alpha', 'zeta'), tree)).not.toThrow()
    expect(refusal(() => validateLayout(record('zeta', 'zeta')))).toBeInstanceOf(CarveLayoutError)
  })

  it('orders a named slot called like a node field by the declaration too', () => {
    const declared = (slots: string[]) => ({ ...extensionTree,
      extensions: [{ name: 'x.pair', required: false, version: '1', slots }] }) as unknown as DocumentNode
    expect(() => validateLayout(record('title', 'body'), declared(['title', 'body']))).not.toThrow()
    expect(refusal(() => validateLayout(record('body', 'title'), declared(['title', 'body'])))).toBeInstanceOf(CarveLayoutError)
    expect(() => validateLayout(record('body', 'title'))).not.toThrow()
  })

  it('refuses a path that goes back into a named slot already left', () => {
    const entries = (...paths: string[]): SourceLayout => ({
      ...record('a', 'b'), nodes: [{ path: '/children/0', startByte: 0, endByte: 6 },
        ...paths.map((path, at) => ({ path: `/children/0/slots/${path}`, startByte: at, endByte: at + 1 }))],
    })
    expect(() => validateLayout(entries('a/0', 'a/1', 'b/0', 'c/0'))).not.toThrow()
    for (const paths of [['a/0', 'b/0', 'a/0'], ['a/1', 'b/0', 'a/0'], ['a/0', 'b/0', 'c/0', 'a/1']]) {
      const error = refusal(() => validateLayout(entries(...paths)))
      expect(error).toBeInstanceOf(CarveLayoutError)
      expect((error as CarveLayoutError).path).toBe(`/nodes/${paths.length}/path`)
    }
  })

  it('refuses a tree that is no object', () => {
    const error = refusal(() => validateLayout(record('zeta', 'alpha'), 'tree' as never))
    expect(error).toBeInstanceOf(CarveOptionError)
    expect((error as CarveOptionError).option).toBe('tree')
  })
})

describe('importDocument of the root entry (C2-T-005, C2-T-076)', () => {
  const bbcode = '[b]bold[/b] and [i]it[/i]'
  const bytes = (text: string) => new TextEncoder().encode(text)

  it('reads BBCode as the import entry does', () => {
    const core = importDocument(bbcode, { from: 'bbcode' })
    expect(core.source).toBe(importAny(bbcode, { from: 'bbcode' }).source)
    expect(core.source).toBe('*bold* and /it/\n')
  })

  it('reads text or UTF-8 bytes alike', () => {
    expect(importDocument(bytes(bbcode), { from: 'bbcode' }).source).toBe(importDocument(bbcode, { from: 'bbcode' }).source)
    const html = '<p>café <em>x</em></p>'
    expect(importDocument(bytes(html), { from: 'html' }).source).toBe(importDocument(html, { from: 'html' }).source)
    expect(importAny(bytes('# a'), { from: 'gfm' }).source).toBe(importAny('# a', { from: 'gfm' }).source)
  })

  it('refuses ill-formed bytes and inputs that are neither text nor bytes with ImportInputError', () => {
    for (const from of ['html', 'bbcode'] as const) {
      expect(refusal(() => importDocument(new Uint8Array([0x61, 0xff]), { from }))).toBeInstanceOf(ImportInputError)
      expect(refusal(() => importDocument([1] as never, { from }))).toBeInstanceOf(ImportInputError)
    }
    expect(refusal(() => importAny(new Uint8Array([0xc3]), { from: 'djot' }))).toBeInstanceOf(ImportInputError)
  })

  it('refuses the HTML-only options on BBCode', () => {
    for (const key of ['rawHtml', 'adapter', 'listTable', 'maxNodes', 'maxDepth'] as const) {
      const value = key === 'adapter' ? 'generic' : key === 'maxNodes' || key === 'maxDepth' ? 5 : true
      const error = refusal(() => importDocument(bbcode, { from: 'bbcode', [key]: value }))
      expect(error).toBeInstanceOf(CarveOptionError)
      expect((error as CarveOptionError).option).toBe(key)
    }
  })

  it('still points the formats outside the specification at the import entry', () => {
    expect((refusal(() => importDocument('# a', { from: 'djot' } as never)) as Error).message).toContain('@markup-carve/carve/import')
  })
})
