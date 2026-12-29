import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { CLAUSE_CASES } from '../scripts/corpus.ts'
import { newCaseMismatches, removeCliBundle } from '../scripts/corpus-new.mjs'
import { createIncrementalLintSession, lint } from '../src/index.ts'

interface Case { id: string, summary: string }

// The cases of carve#8881, newer than the pin; they leave data/ with the rules of the ahead files.
const { cases } = JSON.parse(readFileSync(new URL('../data/lint-cases-ahead.json', import.meta.url), 'utf8')) as { cases: Case[] }

afterAll(removeCliBundle)

describe('C2-W-106, C2-W-156: the separator row of a Markdown table (carve#8881)', () => {
  it.each(cases.map((entry) => [entry.id, entry.summary, entry] as const))('%s, %s', (_id, _summary, entry) => {
    expect(newCaseMismatches(entry)).toEqual([])
  })

  it('holds no case that the pin already states', () => {
    const pinned = new Map(CLAUSE_CASES.map((entry) => [entry.id, JSON.stringify(entry)]))
    expect(cases.filter((entry) => pinned.get(entry.id) === JSON.stringify(entry)).map((entry) => entry.id)).toEqual([])
  })
})

describe('the first line of a joined table row in a container', () => {
  const found = (source: string, options = {}): [string, string][] => lint(source, options)
    .map(({ code, range }) => [code, Buffer.from(source).subarray(range!.startOffset, range!.endOffset).toString()])

  it.each([
    ['at the top', '| é |\n%% c\n+ b |\n'],
    ['in an item', '- | é |\n  %% c\n  + b |\n'],
    ['in an ordered item in a quote', '> 1. | é |\n>    %% c\n>    + b |\n'],
    ['in an item of an item', '- - | é |\n    %% c\n    + b |\n'],
    ['in a description', ':: t\n: | é |\n  %% c\n  + b |\n'],
    ['in a footnote', 'x[^1]\n\n[^1]: | é |\n  %% c\n  + b |\n'],
  ])('C2-B-175: a comment between the lines of the row is reported %s', (_where, source) => {
    expect(found(source)).toEqual([['comment-splits-table-row', '%% c']])
  })

  it('a separator row below a joined row in an item reads the first row without the list marker', () => {
    expect(found('- | a |\n  + b |\n  |---|\n')).toEqual([['markdown-table-separator-row', '|---|']])
    expect(found('- | - |\n  + |\n  |---|\n', { upgrade: true })).toEqual([])
  })
})

it('an incremental session finds the separator row that an edit makes', () => {
  const session = createIncrementalLintSession()
  for (const source of ['x\n\n| a |\n| b |\n\ny\n', 'x\n\n| a |\n|---|\n\ny\n', 'x\n\n| - |\n|---|\n\ny\n', 'x\n\nz\n\n| a |\n|---|\n\ny\n']) {
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  }
})
