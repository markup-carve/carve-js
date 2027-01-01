// C2-A-171: a stored tree can nest as deep as the reader takes it, which a chain of includes makes deeper than the call stack.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CarveTreeError, encodeTree } from '../src/index.ts'
import { migrateTree } from './index.ts'

const QUOTES = 199

const quotes = (count: number, inner: object): object => {
  let node = inner
  for (let at = 0; at < count; at++) node = { type: 'block_quote', children: [node] }
  return node
}

/** A chain of `files` included files, each of `QUOTES` nested quotes around the next one. */
const chain = (astVersion: string, files: number): object => {
  let node = quotes(QUOTES, { type: 'paragraph', children: [{ type: 'text', value: 'é' }] })
  for (let at = 1; at < files; at++) node = quotes(QUOTES, { type: 'include', path: `f${at}.crv`, file: `f${at}.crv`, children: [node] })
  return { type: 'document', astVersion, children: [node] }
}

const holding = (astVersion: string, depth: number): object => {
  let value: unknown = 1
  for (let at = 0; at < depth; at++) value = { a: value }
  return { type: 'document', astVersion, extensions: [{ name: 'org.x', version: '1', required: false, slots: [] }],
    children: [{ type: 'paragraph', children: [{ type: 'text', value: 'x' }], data: { 'org.x': value } }] }
}

describe('migration of a deeply nested tree', () => {
  for (const version of ['1.2', '2.0']) {
    for (const [name, build, depth] of [['a chain of 17 files', chain, 17], ['deep data', holding, 20_000]] as const) {
      it(`keeps ${name} of contract ${version}, alone and in an envelope`, () => {
        const wanted = encodeTree(migrateTree(build('3.0', depth)).tree)
        assert.equal(encodeTree(migrateTree(build(version, depth)).tree), wanted)
        const { tree, envelope } = migrateTree({ astVersion: version, document: build(version, depth) })
        assert.equal(encodeTree(tree), wanted)
        assert.equal(envelope?.document, tree)
      })
    }

    it(`refuses a value that holds itself in contract ${version}, and keeps one that stands twice`, () => {
      const quote: { type: string, children: object[] } = { type: 'block_quote', children: [] }
      quote.children.push(quotes(3, quote))
      assert.throws(() => migrateTree({ type: 'document', astVersion: version, children: [quote] }),
        (error) => error instanceof CarveTreeError && error.reason === 'not-a-tree')
      const data: { self?: object } = {}
      data.self = data
      assert.throws(() => migrateTree({ type: 'document', astVersion: version, children: [{ type: 'paragraph', children: [], data }] }), CarveTreeError)
      const text = { type: 'paragraph', children: [{ type: 'text', value: 'x' }] }
      const twice = { type: 'document', astVersion: version, children: [text, { type: 'block_quote', children: [text] }] }
      assert.equal(migrateTree(twice).tree.children.length, 2)
    })

    it(`refuses nesting past the limit of the reader in contract ${version} as the reader does`, () => {
      const document = { type: 'document', astVersion: version, children: [quotes(10_000, { type: 'paragraph', children: [] })] }
      for (const input of [document, { astVersion: version, document }]) {
        assert.throws(() => migrateTree(input), (error) => error instanceof CarveTreeError && error.reason === 'too-deep')
      }
    })
  }
})
