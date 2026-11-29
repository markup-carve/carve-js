import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { format, render, validateTree } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

interface Case {
  id: string
  from: 'gfm' | 'djot'
  input: string
  expectedSource?: string
  expectedHtml?: string
  expectedDiagnostics?: string[]
  expectedAssessments?: [string, number, string, string, string][]
  skip?: string
}

const cases = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/carryover-01.json'), 'utf8')) as Case[]

function mismatches(row: Case): string[] {
  if (row.skip !== undefined) return []
  const result = importDocument(row.input, { from: row.from })
  validateTree(result.document)
  const found: string[] = []
  if (result.source !== row.expectedSource) found.push('source')
  if (render(result.document) !== row.expectedHtml) found.push('html')
  if (JSON.stringify(result.diagnostics.filter(entry => entry.channel !== 'import-assessment').map(entry => entry.code)) !==
    JSON.stringify(row.expectedDiagnostics)) found.push('diagnostics')
  if (row.expectedAssessments !== undefined && JSON.stringify(result.diagnostics.filter(entry => entry.channel === 'import-assessment')
    .map(entry => [entry.code, entry.sourceLine, entry.fidelity, entry.severity, entry.confidence])) !==
    JSON.stringify(row.expectedAssessments)) found.push('assessments')
  if (format(result.source) !== result.source) found.push('canonical')
  return found
}

describe('0.1 Markdown and Djot input carryover on the 0.2 import routes', () => {
  it('keeps the complete old population and names every obsolete subject', () => {
    expect(cases).toHaveLength(183)
    expect(new Set(cases.map(row => row.id)).size).toBe(cases.length)
    expect(cases.filter(row => row.id.startsWith('corpus/'))).toHaveLength(88)
    expect(cases.filter(row => row.id.startsWith('fidelity/'))).toHaveLength(89)
    expect(cases.filter(row => row.id.startsWith('target/'))).toHaveLength(6)
    expect(cases.filter(row => row.skip !== undefined)).toHaveLength(6)
    for (const row of cases) {
      if (row.skip !== undefined) {
        expect(row.skip.length, row.id).toBeGreaterThan(20)
      } else {
        expect(row.expectedSource, row.id).toBeDefined()
        expect(row.expectedHtml, row.id).toBeDefined()
        expect(row.expectedDiagnostics, row.id).toBeDefined()
      }
    }
  })

  it.each(cases.filter(row => row.skip === undefined))('$id', (row) => {
    expect(mismatches(row)).toEqual([])
  })

  it('recognizes an authored top-level alert without claiming an escaped or nested marker', () => {
    const input = '> [!NOTE]\n> Body.\n\n> \\[!TIP]\n> Literal.\n\n> Outer.\n> > [!WARNING]\n> > Nested.\n'
    const result = importDocument(input, { from: 'gfm', constructs: true })
    expect(result.document.children.map(node => node.type)).toEqual(['admonition', 'block_quote', 'block_quote'])
    expect(result.source).toContain('> [!TIP]')
    expect(result.source).toContain('> > [!WARNING]')
    expect(result.source).not.toContain('\u0001')
    expect(result.constructs).toBeDefined()
    for (const spaces of [0, 1, 2, 3]) {
      const prefix = ' '.repeat(spaces)
      expect(importDocument(`${prefix}> [!NOTE]\n${prefix}> Body\n`, { from: 'gfm' }).document.children[0]?.type)
        .toBe('admonition')
    }
  })

  it('keeps a literal marker prefix and a bodyless quote as text', () => {
    expect(importDocument('> @!NOTE]\n> Body\n', { from: 'gfm' }).document.children[0]?.type).toBe('block_quote')
    expect(importDocument('> [!NOTE]\n', { from: 'gfm' }).document.children[0]?.type).toBe('block_quote')
    expect(importDocument('```\n> [!NOTE]\n```\n', { from: 'gfm' }).source).toContain('> [!NOTE]')
    expect(importDocument('<!--\n> [!NOTE]\n-->\n', { from: 'gfm' }).source).toContain('> [!NOTE]')
  })

  it('records a bodyless quote and a later alert under their actual node types', () => {
    const result = importDocument('> [!NOTE]\n\n> [!TIP]\n> Body\n', { from: 'gfm', constructs: true })
    expect(result.constructs?.filter(entry => entry.construct === 'blockQuote').map(entry => [entry.node, entry.status]))
      .toEqual([['block_quote', 'preserved'], ['admonition', 'preserved']])
  })

  it('keeps a quote marker as a reference link when the quote is no alert', () => {
    const definition = '\n[!NOTE]: /target\n'
    const bodyless = importDocument(`> [!NOTE]\n${definition}`, { from: 'gfm' })
    expect(bodyless.source).toContain('[!NOTE](/target)')
    const nested = importDocument(`- item\n  > [!NOTE]\n  > Body\n${definition}`, { from: 'gfm' })
    expect(nested.source).toContain('[!NOTE](/target)')
  })

  it('matches a top-level alert after a quote in a footnote definition', () => {
    const input = '[^a]:\n    > Plain\n\n> [!TIP]\n> Top\n\nref[^a]\n'
    const result = importDocument(input, { from: 'gfm', constructs: true })
    expect(result.document.children[0]?.type).toBe('admonition')
    expect(result.constructs?.filter(entry => entry.construct === 'blockQuote').map(entry => [entry.node, entry.status]))
      .toEqual([['block_quote', 'preserved'], ['admonition', 'preserved']])
  })

  it('lifts only a GFM task box in a loose item', () => {
    const task = importDocument('1. a\n\n2. [x] done\n', { from: 'gfm' })
    const list = task.document.children[0]
    expect(list?.type === 'list' ? list.children[1]?.task?.mark : undefined).toBe('x')
    expect(task.diagnostics.filter(entry => entry.channel !== 'import-assessment').map(entry => entry.code)).toEqual([])
    const authored = importDocument('1. a\n\n2. <input type="checkbox" disabled=""> done\n', { from: 'gfm' })
    const authoredList = authored.document.children[0]
    expect(authoredList?.type === 'list' ? authoredList.children[1]?.task : undefined).toBeUndefined()
  })
})
