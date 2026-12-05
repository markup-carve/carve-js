import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { type DocumentNode, formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { type Inline } from '../src/ast.ts'
import { parseWithLayout } from '../src/api.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { HELD } from '../scripts/corpus-held.ts'

const cases = (JSON.parse(readFileSync(new URL('../data/conformance/clause-cases.json', import.meta.url), 'utf8')) as {
  cases: { id: string, input: string, expected: { carve?: string } }[]
}).cases

function caseOf(id: string): { input: string, expected: string } {
  const found = cases.find((entry) => entry.id === id)!
  return { input: found.input, expected: found.expected.carve! }
}

function paragraph(children: Inline[]): DocumentNode {
  return { type: 'document', astVersion: '2.0', children: [{ type: 'paragraph', children }] }
}

it('C2-W-088 repairs every reported construct from one parse of a capped fence group', () => {
  const n = 230
  const openers = Array.from({ length: n }, (_, at) => ':'.repeat(n + 3 - at))
  const input = [...openers, '+', '', ...openers.slice().reverse()].join('\n') + '\n'
  const result = writeTreeWithStats(parse(input), undefined, 'repair', true, undefined, input)
  expect(result.output.diagnostics).toEqual([])
  expect(result.stats.parses).toBeLessThan(200)
  expect(treesEqual(parse(result.output.source), parse(input))).toBe(true)
})

it('C2-W-092 plans text fence and continuation lines at the block depth cap', () => {
  const n = 230
  const openers = Array.from({ length: n }, (_, at) => ':'.repeat(n + 3 - at))
  const input = [...openers, '+', '', ...openers.slice().reverse()].join('\n') + '\n'
  const result = writeTreeWithStats(parse(input), undefined, 'plan', false, undefined, input)
  expect(result.stats.planned).toBe(1)
  expect(result.stats.parses).toBe(0)
  expect(result.output.diagnostics).toEqual([])
  expect(treesEqual(parse(result.output.source), parse(input))).toBe(true)
})

it('C2-W-088 bounds probe work for nested links with literal terminal labels', () => {
  const n = 546
  const input = '^*[*[[*'.repeat(n) + '^*[*x](u)' + '^]]](u)'.repeat(n) + '\n'
  const parsed = parseWithLayout(input)
  const result = writeTreeWithStats(parsed.document, { layout: parsed.layout }, 'plan', false, undefined, input)
  expect(result.output.diagnostics).toEqual([])
  expect(result.stats.work[0]![1]).toBeLessThan(225 * input.length)
  expect(treesEqual(parse(result.output.source), parse(input))).toBe(true)
})

it('C2-W-088 escapes nested block openers reported by the same read-back parse', () => {
  expect(formatWithDiagnostics('[^a]: x\n- > a')).toEqual({ source: '[^a]: x\n  \\- \\> a\n', diagnostics: [] })
  expect(formatWithDiagnostics('[^a]: x\n- ```')).toEqual({ source: '[^a]: x\n  \\- \\```\n', diagnostics: [] })
})

it('C2-W-088 repairs the superscript paragraph in rounds bounded by its nesting depth', () => {
  const { input, expected } = caseOf('CC-1566')
  const result = writeTreeWithStats(parse(input), undefined, 'repair', true, undefined, input)
  expect(HELD.get('CC-1566')?.fields).toContain('carve')
  expect(result.output.source).not.toBe(expected)
  expect(treesEqual(parse(result.output.source), parse(input))).toBe(true)
  expect(result.output.diagnostics).toEqual([])
  expect(result.stats.parses).toBeLessThan(325)
})

it('C2-W-088 retains the repair across repeated paragraphs at 32 KB', () => {
  const { input: paragraph } = caseOf('CC-1566')
  const input = paragraph.repeat(12)
  const result = formatWithDiagnostics(input)
  expect(result.diagnostics.filter((entry) => entry.channel === 'render-loss')).toEqual([])
  expect(treesEqual(parse(result.source), parse(input))).toBe(true)
})

it('C2-W-125 keeps bracket pairs on opposite sides of a nested link separate', () => {
  const { input, expected } = caseOf('CC-1567')
  expect(formatWithDiagnostics(input)).toEqual({ source: expected, diagnostics: [] })
})

it('C2-W-088 preserves a multiline emphasis while repairing a later opener', () => {
  const input = '{/:\n/}!/\n/-\\/'
  const result = formatWithDiagnostics(input)
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), parse(input))).toBe(true)
})

it('C2-W-125 keeps jointly effective trials after grouped construct escapes', () => {
  const input = '\\}{/\\`\\/{/\\`/![/}`a`%'
  const result = formatWithDiagnostics(input)
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), parse(input))).toBe(true)
})

it('C2-W-117 repairs a text construct behind a text whose leading space is lost', () => {
  const result = writeWithDiagnostics(paragraph([{ type: 'text', value: ' w' }, { type: 'text', value: 'a *b*' }]))
  expect(result.source).toBe(' wa \\*b*\n')
  expect(result.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
    ['field-unspellable', '/children/0/children/0/value'],
  ])
})

it('C2-W-117 repairs a pair behind a lost leading space', () => {
  const result = writeWithDiagnostics(paragraph([
    { type: 'text', value: ' w' }, { type: 'emphasis', children: [{ type: 'text', value: 'b ' }] },
  ]))
  expect(result.source).toBe(' w{/b /}\n')
  expect(result.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
    ['field-unspellable', '/children/0/children/0/value'],
  ])
})

it('C2-W-117 reports fields on a later text after an earlier text is lost', () => {
  const result = writeWithDiagnostics(paragraph([
    { type: 'text', value: ' \t' }, { type: 'text', value: ' w', dir: 'rtl' },
  ]))
  expect(result.source).toBe(' \t w\n')
  expect(result.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
    ['field-unspellable', '/children/0/children/0/value'],
    ['field-unspellable', '/children/0/children/1'],
  ])
})
