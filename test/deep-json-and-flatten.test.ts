import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { CarveTreeError, decodeTree, encodeTree, parse } from '../src/index.ts'
import type { DocumentNode } from '../src/index.ts'

/** Runs `code` in a new process with the default stack: a warmed-up one has smaller frames, which hides an overflow. */
const fresh = (code: string): unknown => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
const { parse, decodeTree, encodeEnvelope, encodeTree, renderView, render } = await import('./src/index.ts')
const { encodeRenderView } = await import('./src/ast-json.ts')
const { flatten } = await import('./src/flatten.ts')
const count = (text, part) => text.split(part).length - 1
const chain = (open, rest, files) => {
  const texts = Array.from({ length: files }, (_, at) => open + 'lead' + at + '\\n' + rest.trimEnd() + '\\n' + rest +
    (at < files - 1 ? '{{ l' + (at + 1) + '.crv }}' : 'end') + '\\n')
  const resolver = ({ path }) => ({ id: path, text: texts[Number(path.slice(1, -4))] })
  return [texts[0], { includes: { file: 'main.crv', resolver } }]
}
const quotes = (files, depth = 199) => chain('> '.repeat(depth), '> '.repeat(depth), files)
const refusal = (run) => { try { return run() } catch (error) { return error.name + ' ' + error.reason } }
console.log(JSON.stringify(${code}))`], { encoding: 'utf8' }))

const nested = (levels: number): DocumentNode => {
  const document = parse('x\n')
  let data: Record<string, unknown> = { b: [1, 'é\u2028', null, true], a: { z: -0, y: 1e21 } }
  for (let at = 0; at < levels; at++) data = at % 2 === 0 ? { list: [data, []], also: {} } : { zz: at, inner: data, gone: undefined }
  return { ...document, data } as DocumentNode
}

/** The order of C2-A-217, by the built-in writer. */
const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, sorted(item)]))
}

describe('JSON of a deep tree (C2-A-165, C2-A-171, C2-A-217)', () => {
  it('holds every block of 17 included files with 199 nested quotes each, and reads back', () => {
    expect(fresh(`(([source, options]) => {
      const tree = parse(source, options)
      const texts = [encodeTree(tree), encodeEnvelope(tree), encodeRenderView(renderView(source, options))]
      return [...texts.map((json) => [count(json, '"block_quote"'), count(JSON.stringify(Object.keys(JSON.parse(json))), 'children')]),
        encodeTree(decodeTree(texts[0])) === texts[0], render(decodeTree(texts[1])) === render(tree)]
    })(quotes(17))`)).toEqual([[3383, 1], [3383, 0], [3383, 1], true, true])
  }, 60_000)

  it.each([0, 100, 126, 127, 128, 129, 400])('is the text of the built-in writer for data nested %i times', (levels) => {
    expect(encodeTree(nested(levels))).toBe(JSON.stringify(sorted(nested(levels))))
  })

  it('writes an envelope in the order of the built-in writer where that has no stack', () => {
    expect(fresh(`(([source, options]) => {
      const tree = parse(source, options)
      const own = encodeEnvelope(tree)
      const native = JSON.stringify
      JSON.stringify = (value) => { if (value?.document) throw new RangeError('no stack'); return native(value) }
      try { return encodeEnvelope(tree) === own } finally { JSON.stringify = native }
    })(quotes(3))`)).toBe(true)
  }, 60_000)

  it('reads extension data nested deeper than the call stack', () => {
    expect(fresh(`(() => {
      const levels = 20000
      const document = { ...parse('x\\n'), extensions: undefined }
      const data = '['.repeat(levels) + ']'.repeat(levels)
      const json = encodeEnvelope({ ...document, data: { 'example.foo': 0 }, extensions: [{ name: 'example.foo', version: '1.0', required: false, slots: [] }] })
      const text = json.replace('"example.foo":0', () => '"example.foo":' + data)
      return [text.length - json.length, refusal(() => encodeEnvelope(decodeTree(text)) === text)]
    })()`)).toEqual([39_999, true])
  }, 60_000)

  it('refuses a tree that holds itself', () => {
    const document = parse('> x\n')
    const quote = document.children[0] as unknown as { children: unknown[] }
    quote.children.push(quote)
    expect(() => encodeTree(document)).toThrow(CarveTreeError)
  })

  it('replaces each escaped U+0000 of a string, at any depth and place (C2-A-044)', () => {
    const json = encodeTree({ ...parse('ab\n\n> cd\n'), metadata: { keywords: ['x', 'y\\u0000'] } } as unknown as DocumentNode)
      .replace('"ab"', '"a\\u0000b"').replace('"cd"', '"\\u0000cd\\u0000"').replace('["x"', '["x\\u0000"')
    const text = encodeTree(decodeTree(json))
    expect([text.includes('"a\ufffdb"'), text.includes('"\ufffdcd\ufffd"'), text.includes('"x\ufffd"')]).toEqual([true, true, true])
    expect(text).toContain('y\\\\u0000')
  })
})

describe('flatten of a deep chain of includes', () => {
  it('writes a chain that one file can hold, and refuses a deeper one as too deep', () => {
    expect(fresh(`[quotes(2, 99), quotes(17, 11), quotes(5), quotes(17), chain('- '.repeat(99), '  '.repeat(99), 17)].map((chained) =>
      refusal(() => { const { same, source } = flatten(parse(...chained)); return [same, source.includes('end')] }))`))
      .toEqual([[true, true], [true, true], ...Array.from({ length: 3 }, () => 'CarveTreeError too-deep')])
  }, 60_000)
})
