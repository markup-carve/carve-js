// The search for stray code spans takes one pass over the reports and one over the texts, however many spans it finds.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import type { Diagnostic } from '../src/diagnostics.ts'
import { substringsIn } from '../src/substrings.ts'
import { withoutStrayCode } from '../src/write-stray-code.ts'
import { expectBuiltInputScansLinearly, perfIt } from './helpers/scaling.ts'

interface Written { output: { source: string, diagnostics: readonly Diagnostic[] } }
interface Shape { blocks: Block[], source: string, reports: [code: Diagnostic['code'], path: string][] }

const text = (value: string): Inline => ({ type: 'text', value })
const strong: Inline = { type: 'strong', children: [text('b')] }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const list = <Item>(count: number, item: (at: number) => Item): Item[] => Array.from({ length: count }, (_, at) => item(at))

/** Longer than the run of a span, so that a search for a span stops at each of them. */
const TICKS = '`'.repeat(50)

// The first two sources have a paragraph more than their tree, so the leaves do not match one by one.
const SHAPES = {
  'reports of the blocks around the texts': (count: number): Shape => ({
    blocks: list(count, (at) => ({ type: 'block_quote', children: [paragraph(text(`a\`b w${at}`))] })),
    source: `${list(count, (at) => `> a\\\`b w${at}\n\n`).join('')}z\n`,
    reports: list(count, (at) => ['structure-unspellable', `/children/${at}`]),
  }),
  'spans that lost texts hold': (count: number): Shape => ({
    blocks: list(count, (at) => paragraph(text(`${TICKS}c${at}${TICKS}`))),
    source: `${list(count, (at) => `\`c${at}\`\n\n`).join('')}z\n`,
    reports: list(count, (at) => ['field-unspellable', `/children/${at}/children/0/value`]),
  }),
  'spans of one paragraph that its lost texts hold': (count: number): Shape => ({
    blocks: [paragraph(...list(count, (at) => [text(`${TICKS}c${at}${TICKS} `), strong]).flat())],
    source: `${list(count, (at) => `\`c${at}\` *b*`).join('')}\n`,
    reports: list(count, (at) => ['field-unspellable', `/children/0/children/${2 * at}/value`]),
  }),
}

/** The source that the search keeps where the first write gives that of `shape` and each later one gives `second`. */
function searched({ blocks, source, reports }: Shape, second = source): string {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: blocks }
  const diagnostics = reports.map(([code, path]): Diagnostic => ({ code, path, message: '', severity: 'warning', channel: 'render-loss' }))
  let next = source
  return withoutStrayCode<Written>(document, true, () => {
    const output = { source: next, diagnostics }
    next = second
    return { output }
  }).output.source
}

describe('the search for stray code spans (carve-js#6993)', () => {
  const shapes = new Map<string, Shape>()
  // scripts/run-perf-tests.mjs finds a file by a plain `perfIt` call.
  for (const [label, shape] of Object.entries(SHAPES)) {
    perfIt(`grows with the document: ${label}`, () => {
      const built = (count: number): string => {
        const input = shape(count)
        shapes.set(input.source, input)
        return input.source
      }
      expectBuiltInputScansLinearly((source) => { searched(shapes.get(source)!) }, built,
        { label, smallRepeats: 250, largeRepeats: 2000, minSampleMs: 20 })
    })
  }

  it('takes a span for a stray one only where no lost text holds it or another text does too', () => {
    const shape = SHAPES['spans that lost texts hold'](3)
    const escaped = shape.source.replaceAll('`', '\\`')
    const reports = shape.reports.slice(0, 2)
    const [first, second] = shape.blocks
    expect(searched(shape, escaped)).toBe(shape.source)
    expect(searched({ ...shape, reports }, escaped)).toBe(escaped)
    expect(searched({ ...shape, blocks: [first!, second!, first!], reports }, escaped)).toBe(escaped)
  })
})

describe('the search for many strings in a text', () => {
  // The longest ones are searched one by one.
  const long = list(16, (at) => `-${at}`.repeat(9))

  it('finds a string that ends another one, and one that only its start stands for', () => {
    const found = substringsIn(`xabcy${' '.repeat(40)}`, new Set([...long, 'abc', 'bc', 'c', 'abcd', 'bcd', '']))
    expect(found).toEqual(new Set(['abc', 'bc', 'c', '']))
    expect(substringsIn('', new Set(['a', '']))).toEqual(new Set(['']))
  })

  it('finds a long string beside short ones', () => {
    expect(substringsIn(`ab${long[3]}`, new Set([...long, 'ab', 'ba', 'z'.repeat(1_000_000)]))).toEqual(new Set([long[3], 'ab']))
  })

  it('finds what a search for each alone finds', () => {
    const word = (at: number, length: number): string => Array.from({ length }, (_, unit) => 'ab`\u{1f600}'[(at >> (unit * 2)) & 3]).join('')
    const words = new Set([1, 2, 3, 4].flatMap((length) => list(4 ** length, (at) => word(at, length))))
    for (let at = 7; at < 1e9; at = at * 3 + 1) {
      const held = word(at, 15)
      expect(substringsIn(held, words)).toEqual(new Set([...words].filter((each) => held.includes(each))))
    }
  })
})
