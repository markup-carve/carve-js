import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { LineShapes } from '../scripts/generate-writer-blocks.ts'
import { generateWriterTables } from '../scripts/generate-writer-tables.ts'
import {
  BARE_DIV_LINE, CARET_ALONE, CARET_LINE, CODE_INTERRUPT, COMMENT_FENCE, CONTAINER_MARKS, COUNTER_MARK, DECIMAL_LINE,
  DEFINITION_LINE, DIV_FENCE, isHeadingCode, isOrderedCode, isOrderedDelimiter, LINE_FIRST, ORDERED_INTERRUPT, STANZA_FENCE,
} from '../src/write-tables.ts'

describe('C2-W-092 block predicates', () => {
  it('distinguishes a first line character from a container ending and a counter prefilter', () => {
    for (let code = 0; code < 128; code++) {
      const char = String.fromCharCode(code)
      expect(LINE_FIRST.includes(char)).toBe('!#$%*+-.:=>[^`{|'.includes(char))
      expect(isHeadingCode(code)).toBe('#='.includes(char))
      expect(CONTAINER_MARKS.has(code)).toBe('*+-.):>'.includes(char))
      expect(COUNTER_MARK.test(char)).toBe('#=*+-:>|`%^!{'.includes(char))
      expect(isOrderedCode(code)).toBe(isOrderedDelimiter(char))
    }
    expect(isOrderedDelimiter(undefined)).toBe(false)
    expect(isOrderedDelimiter('')).toBe(false)
    expect(isOrderedDelimiter(').')).toBe(false)
  })

  it('distinguishes ordered, caption and definition boundaries', () => {
    for (const prefix of ['1.', 'a)', 'i.', 'A)', 'I)', 'A. ', 'I. ']) expect(ORDERED_INTERRUPT.test(prefix + ' x')).toBe(true)
    for (const prefix of ['2.', 'b)', 'ii.', 'A.', 'I.', '.']) expect(ORDERED_INTERRUPT.test(prefix + ' x')).toBe(false)
    expect(DECIMAL_LINE.test('123456789) x')).toBe(true)
    expect(DECIMAL_LINE.test('1234567890. x')).toBe(false)
    expect(CARET_ALONE.test('^ \t')).toBe(true)
    expect(CARET_LINE.test('^ \tx')).toBe(true)
    expect(CARET_LINE.test('^\tx')).toBe(false)
    expect(DEFINITION_LINE.test('[a\\]b]: x')).toBe(true)
    expect(DEFINITION_LINE.test('[a]b]: x')).toBe(false)
  })

  it('recognizes bare div closers and comment runs inside stanzas', () => {
    expect(BARE_DIV_LINE.test('  ' + DIV_FENCE + ':\t')).toBe(true)
    expect(BARE_DIV_LINE.test(DIV_FENCE + ' x')).toBe(false)
    expect(STANZA_FENCE.test('\n  ' + COMMENT_FENCE + ' x')).toBe(true)
    expect(STANZA_FENCE.test('\n' + DIV_FENCE + ' x\n')).toBe(false)
    expect(CODE_INTERRUPT.test('###### x')).toBe(true)
    expect(CODE_INTERRUPT.test('####### x')).toBe(false)
    expect(CODE_INTERRUPT.test('= x')).toBe(false)
  })

  it('projects changes in heading run bounds into both scanners', () => {
    const generated = generateWriterTables(file => {
      const data = readFileSync(new URL('../data/' + file, import.meta.url), 'utf8')
      if (file !== 'line-shapes.json') return data
      const copy = JSON.parse(data) as LineShapes
      for (const row of copy.shapes) {
        const run = row.sequence?.[0]
        if (row.name === 'heading' && run?.part === 'run') run.max = 5
      }
      return JSON.stringify(copy)
    })
    expect(generated).toContain('export const HEADING_MAX = 5')
    expect(generated).toContain('#{1,5}')
  })
})

describe('line opener coverage', () => {
  it('rejects a missing writer predicate even when another heading spelling is present', () => {
    expect(() => generateWriterTables(file => {
      const data = readFileSync(new URL('../data/' + file, import.meta.url), 'utf8')
      if (file !== 'conformance/writer-escape-tables.json') return data
      const copy = JSON.parse(data) as { opener_kinds: { name: string, predicates: { parser_row: string, opener: string }[] }[] }
      for (const kind of copy.opener_kinds) {
        if (kind.name === 'line_first') {
          kind.predicates = kind.predicates.filter(row => row.parser_row !== 'heading' || row.opener !== '=')
        }
      }
      return JSON.stringify(copy)
    })).toThrow('Incomplete line openers for heading')
  })

  it('rejects a heading literal carrying a run bound', () => {
    expect(() => generateWriterTables(file => {
      const data = readFileSync(new URL('../data/' + file, import.meta.url), 'utf8')
      if (file !== 'line-shapes.json') return data
      const copy = JSON.parse(data) as LineShapes
      for (const row of copy.shapes) {
        const run = row.sequence?.[0]
        if (row.name === 'heading' && run?.part === 'run') row.sequence = [{ ...run, part: 'literal', text: '#' }]
      }
      return JSON.stringify(copy)
    })).toThrow('Expected a run for heading')
  })
})
