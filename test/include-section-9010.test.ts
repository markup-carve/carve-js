import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { clauseCaseMismatches } from '../scripts/corpus-checks.ts'
import type { ClauseCase } from '../scripts/corpus.ts'
import { newCaseMismatches, removeCliBundle } from '../scripts/corpus-new.mjs'
import { flatten } from '../src/flatten.ts'
import { type DocumentNode, format, type IncludeNode, lint, parse, render, writeWithDiagnostics } from '../src/index.ts'
import { includes } from './support/includes.ts'

// The cases of carve#9010, newer than the pin; they leave the fixtures once the pin holds them.
const { cases } = JSON.parse(readFileSync(new URL('./fixtures/include-section-9010.json', import.meta.url), 'utf8')) as { cases: ClauseCase[] }

afterAll(removeCliBundle)

const expanding = { includes: includes({ 'a.crv': '= Project\n\n== Übersicht\n\nText.\n\n== 🚀 Start\n\nGo.\n' }) }

const tree = (section: string): DocumentNode =>
  ({ type: 'document', astVersion: '3.0', children: [{ type: 'include', path: 'a.crv', section }] }) as unknown as DocumentNode

describe('C2-B-203, C2-N-089: a section name outside ASCII (carve#9010)', () => {
  it.each(cases.map((entry) => [entry.id, entry.summary, entry] as const))('%s, %s', (_id, _summary, entry) => {
    expect(entry.kind === undefined ? clauseCaseMismatches(entry) : newCaseMismatches(entry)).toEqual([])
  })

  it.each(['\u0080', '\u00a0', 'ü', 'a\u2028b', '、', '\ufffd', '\u{10ffff}'])('takes %j, any character at or above U+0080', (section) => {
    const source = `{{ a.crv #${section} }}\n`
    expect((parse(source).children[0] as IncludeNode).section).toBe(section)
    expect(format(source)).toBe(source)
  })

  it('leaves the keys of options and the names of regions ASCII (C2-B-204, C2-B-205)', () => {
    expect(parse('{{ a.crv @region:ü }}').children[0]).toMatchObject({ type: 'include', invalid: ['@region:ü'] })
    expect(parse('{{ a.crv @ü:1 }}').children[0]?.type).toBe('paragraph')
    expect(parse('{{ a.crv @aü:1 }}').children[0]?.type).toBe('paragraph')
  })

  it('writes the section of a tree and reports only a name that is none (C2-W-058)', () => {
    expect(writeWithDiagnostics(tree('Übersicht'))).toMatchObject({ source: '{{ a.crv #Übersicht }}\n', diagnostics: [] })
    expect(writeWithDiagnostics(tree('-ü')).diagnostics).toHaveLength(1)
  })

  it('escapes text that now has the shape of a directive', () => {
    const source = '\\{{ a.crv #Über }}\n'
    expect(format(source)).toBe(source)
    expect(parse(format(source)).children[0]?.type).toBe('paragraph')
  })

  it('expands in flatten', () => {
    expect(flatten(parse('{{ a.crv #🚀-Start }}\n', expanding))).toMatchObject({ source: '== 🚀 Start\n\nGo.\n' })
    expect(render('{{ a.crv #Übersicht }}\n', expanding)).toContain('<h2>Übersicht</h2>')
  })

  it('reports each reserved directive of a line and of a table cell once', () => {
    expect(lint('{{ #ü }} and {{ #a }}\n\n| {{ #日本 }} |\n').map(({ code, range }) => `${code} ${range?.startOffset}`))
      .toEqual(['reserved-syntax 0', 'reserved-syntax 14', 'reserved-syntax 26'])
  })
})
