// C2-T-005, C2-H-137: each call accepts an option of data/options.json exactly when a stage of the call reads it
// (`read_by`), from the one table in src/call-stages.ts (carve-js#6476).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CarveOptionError, decodeTree, encodeTree, format, formatSourcePatch, importDocument, lint, parse, render, renderDiff,
  smartTypographyTree, validateTree, write, writeDocument,
} from '../public/index.ts'
import { type Call, callReads } from '../src/call-stages.ts'

const names = (JSON.parse(readFileSync(join(import.meta.dirname, '../data/options.json'), 'utf8')) as {
  options: { name: string }[]
}).options.map((option) => option.name)

const tree = parse('a')
const json = encodeTree(tree)

const CALLS: readonly [string, Call, (options: Record<string, unknown>) => unknown][] = [
  ['parse', 'parse', (options) => parse('a', options)],
  ['render', 'render', (options) => render('a', options)],
  ['renderDiff', 'renderDiff', (options) => renderDiff(tree, tree, options)],
  ['format', 'format', (options) => format('a', options)],
  ['formatSourcePatch', 'format', (options) => formatSourcePatch('a', options)],
  ['write', 'write', (options) => write(tree, options)],
  ['writeDocument carve', 'writeDocument', (options) => writeDocument('carve', tree, options)],
  ['lint', 'lint', (options) => lint('a', options)],
  ['importDocument', 'importDocument', (options) => importDocument('<p>a</p>', { from: 'html', ...options })],
  ['decodeTree', 'tree', (options) => decodeTree(json, options)],
  ['validateTree', 'tree', (options) => validateTree(tree, options)],
  ['smartTypographyTree', 'tree', (options) => smartTypographyTree(tree, options)],
]

function refusedAsUnread(run: () => unknown): boolean {
  try {
    run()
  } catch (error) {
    if (error instanceof CarveOptionError && error.reason === 'unread-option') return true
    throw error
  }
  return false
}

describe('options per call follow read_by (C2-T-005)', () => {
  for (const [label, call, run] of CALLS) {
    it(label, () => {
      const wrong = names.filter((name) => refusedAsUnread(() => run({ [name]: undefined })) === callReads(call, name))
      expect(wrong).toEqual([])
    })
  }

  it('keeps strictLosses on the carve writer', () => {
    expect(writeDocument('carve', tree, { strictLosses: true }).output).toBe('a\n')
  })

  it('refuses includes on renderDiff, which runs no parse', () => {
    // @ts-expect-error the type leaves out the option as well
    expect(() => renderDiff(tree, tree, { includes: null })).toThrow(CarveOptionError)
  })
})
