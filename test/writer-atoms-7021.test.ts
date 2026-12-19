import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Inline, write } from '../src/index.ts'
import { documentOf, paragraph, text } from './support/tree.ts'
import type { Positions } from '../scripts/generate-writer-atoms.ts'
import { generateWriterTables } from '../scripts/generate-writer-tables.ts'
import {
  ANGLE_CLOSE, CODE_LIKE, CODE_MARK, CODE_UNIT, CODE_END_TYPES, DEFINITION_PADDING, endsWithCodeRun, FINAL_CODE_RUN, INITIAL_CODE_RUN,
  invalidExtensionEnd, invalidSymbolEnd, isExtensionNameChar, isExtensionStart, isNameEndPunctuation, isQuoteRetryNeighbor,
  isSpanMark, isStraightQuote, isTrimmedNameEnd, isUseUnit, NAME_CHARACTER, RESERVED_LABEL, RUN_CHARACTERS, SNIPPET_CODE,
  SPAN_MARKS, STARTS_CODE_RUN, startsComparison, XREF_OPEN,
} from '../src/write-tables.ts'

function project(file: string, change: (data: string) => string): string {
  return generateWriterTables(name => {
    const data = readFileSync(new URL('../data/' + name, import.meta.url), 'utf8')
    return name === file ? change(data) : data
  })
}

describe('C2-W-125 writer position data', () => {
  it('escapes the text hyphen on either side of a tree dash', () => {
    const dash: Inline = { type: 'smart_punctuation', kind: 'en_dash', glyph: '–', source: '--' }
    expect(write(documentOf(paragraph(text('-'), dash)))).toBe('\\---\n')
    expect(write(documentOf(paragraph(dash, text('-'))))).toBe('--\\-\n')
  })

  it('distinguishes code run edges from the set of verbatim nodes', () => {
    expect(CODE_MARK.charCodeAt(0)).toBe(CODE_UNIT)
    expect(INITIAL_CODE_RUN.exec('```x`')?.[0]).toBe('```')
    expect(FINAL_CODE_RUN.exec('```x`')?.[0]).toBe('`')
    expect(STARTS_CODE_RUN).toEqual(new Set(['code', 'raw_inline']))
    expect(CODE_END_TYPES).toEqual(new Set(['code', 'literal_inline', 'math']))
    expect(CODE_LIKE).toEqual(new Set([...STARTS_CODE_RUN, ...CODE_END_TYPES]))
    expect(endsWithCodeRun({ type: 'code', value: 'a' })).toBe(true)
    expect(endsWithCodeRun({ type: 'code', value: 'a', attrs: { classes: ['x'] } })).toBe(false)
    expect(XREF_OPEN + 'id' + ANGLE_CLOSE).toBe('</#id>')
  })

  it('keeps snippet candidates, sigil endings and smart boundaries distinct over ASCII', () => {
    expect(SNIPPET_CODE).toBe('$'.charCodeAt(0))
    for (let code = 0; code < 128; code++) {
      const char = String.fromCharCode(code)
      expect(isUseUnit(code)).toBe(/[ $a-zA-Z0-9_-]/u.test(char))
      expect(isExtensionNameChar(code)).toBe(/[a-zA-Z0-9_-]/u.test(char))
      expect(isExtensionStart(code)).toBe(/[a-zA-Z_]/u.test(char))
      expect(invalidExtensionEnd(code)).toBe('-_'.includes(char))
      expect(invalidSymbolEnd(code)).toBe(char === '-')
      expect(isNameEndPunctuation(code)).toBe('-_.'.includes(char))
      expect(isTrimmedNameEnd(code)).toBe('-.'.includes(char))
      expect(isQuoteRetryNeighbor(char)).toBe('/-'.includes(char))
      expect(isStraightQuote(char)).toBe('"\''.includes(char))
      expect(RUN_CHARACTERS.includes(char)).toBe('!+-.<=>()'.includes(char))
      expect(startsComparison('x' + char + '=', 1)).toBe('!<>'.includes(char))
    }
    expect(startsComparison('=', -1)).toBe(false)
    expect(startsComparison('<', 0)).toBe(false)
    expect(NAME_CHARACTER.test('É')).toBe(true)
    expect(isUseUnit(201)).toBe(false)
    expect(isExtensionNameChar(-1)).toBe(false)
  })

  it('pads reference and definition keys according to their position', () => {
    expect(RESERVED_LABEL.test('@name')).toBe(true)
    expect(DEFINITION_PADDING.test('@name')).toBe(false)
    for (const test of [RESERVED_LABEL, DEFINITION_PADDING]) {
      expect(test.test('^a')).toBe(true)
      expect(test.test('a^')).toBe(false)
    }
  })

  it.each([
    ['end_requires_no_attributes', 'Missing code run attribute guard'],
    ['snippet_name_first', 'Incomplete writer position lists'],
    ['braced_dash_offset', 'Invalid writer position offset'],
  ] as const)('rejects a missing writer position field %s', (key, error) => {
    expect(() => project('writer-repairs.json', data => data.replace(`"${key}"`, '"omitted"'))).toThrow(error)
  })

  it('rejects code run edges outside the inline node catalog', () => {
    expect(() => project('writer-repairs.json', data => data.replace('"raw_inline"', '"code_block"')))
      .toThrow('Invalid inline node type for code run')
  })

  it('requires an ASCII caption mark', () => {
    expect(() => project('caption-number.json', data => data.replace('"char"', '"omitted"')))
      .toThrow('Expected one ASCII mark')
  })

  it('projects changes to the snippet spelling independently of a math prefix', () => {
    const generated = project('writer-repairs.json', data => {
      const copy = JSON.parse(data) as { positions: Positions }
      copy.positions.spelling.snippet_sigil = '?'
      return JSON.stringify(copy)
    })
    expect(generated).toContain('export const SNIPPET_CODE = 63')
    expect(generated).toContain('export const MATH_CODE = 36')
  })

  it('looks up span marks by direction and rejects a conflicting boundary', () => {
    expect(SPAN_MARKS).toEqual({ rowspan: '^', colspan: '<' })
    for (const text of ['<', '^']) expect(isSpanMark(text)).toBe(true)
    for (const text of [undefined, '', '<x', '^^']) expect(isSpanMark(text)).toBe(false)
    const reversed = project('table-marks.json', data => {
      const copy = JSON.parse(data) as { span_marks: { joins: string, mark: string }[] }
      copy.span_marks.reverse()
      return JSON.stringify(copy)
    })
    expect(reversed).toContain('export const SPAN_MARKS = ' + JSON.stringify(SPAN_MARKS))
    expect(() => project('table-marks.json', data => data.replace('"separator": "|"', '"separator": ":"')))
      .toThrow('Inconsistent table boundaries')
  })

  it.each(['', 'ab'])('rejects an opening quote with an invalid glyph %j', glyph => {
    expect(() => project('smart-punctuation.json', data => data.replace('"‘"', JSON.stringify(glyph))))
      .toThrow('Invalid smart quote glyph for left_single_quote')
  })

  it('normalizes ranges before comparing name alphabets and selecting punctuation', () => {
    const generated = project('inline-sigils.json', data => {
      const copy = JSON.parse(data) as { sigils: { name: string, name_shape: { chars?: string[], not_last: string[] } }[] }
      for (const row of copy.sigils) {
        if (row.name !== 'mention') continue
        row.name_shape.chars = ['0', '1-9', 'A-Z', '_', '-', 'a-z']
        row.name_shape.not_last = ['--.']
      }
      return JSON.stringify(copy)
    })
    expect(generated).toBe(project('inline-sigils.json', data => data))
  })

  it('compares only shared run boundaries when a sigil spells out optional defaults', () => {
    const generated = project('inline-sigils.json', data => {
      const copy = JSON.parse(data) as { sigils: { name: string, name_shape: { not_first?: string[], may_be_empty?: boolean } }[] }
      for (const row of copy.sigils) {
        if (row.name === 'tag') row.name_shape.not_first = []
        if (row.name === 'mention') row.name_shape.may_be_empty = false
      }
      return JSON.stringify(copy)
    })
    expect(generated).toBe(project('inline-sigils.json', data => data))
  })

  it('rejects missing and inactive parser replacements and disagreeing dash sources', () => {
    const change = (edit: 'missing' | 'inactive' | 'dash') => project('smart-punctuation.json', data => {
      const copy = JSON.parse(data) as { runs: { source: string, replaced: boolean }[], dashes: { source: string }[] }
      if (edit === 'missing') copy.runs = copy.runs.filter(row => row.source !== '(tm)')
      if (edit === 'inactive') for (const row of copy.runs) if (row.source === '(tm)') row.replaced = false
      if (edit === 'dash') for (const row of copy.dashes) if (row.source === '--') row.source = '-'
      return JSON.stringify(copy)
    })
    expect(() => change('missing')).toThrow('Incomplete writer sources for smart_punctuation_run')
    expect(() => change('inactive')).toThrow('Incomplete writer sources for smart_punctuation_run')
    expect(() => change('dash')).toThrow('Inconsistent smart punctuation source')
  })

  it('distinguishes character ranges from single-unit retry neighbors', () => {
    const change = (field: 'range' | 'neighbor') => project('writer-repairs.json', data => {
      const copy = JSON.parse(data) as { positions: Positions }
      if (field === 'range') copy.positions.spelling.snippet_name_first = ['Z-A']
      else copy.positions.probes.edge.quote_retry_neighbors = ['--']
      return JSON.stringify(copy)
    })
    expect(() => change('range')).toThrow('Invalid ASCII character range')
    expect(() => change('neighbor')).toThrow('Expected one ASCII mark')
  })

  it('rejects offsets that would escape a tree node or a closing brace', () => {
    const change = (field: 'tree' | 'brace') => project('writer-repairs.json', data => {
      const copy = JSON.parse(data) as { positions: Positions }
      if (field === 'tree') copy.positions.ownership.hyphen_offset_when_second_starts_tree_dash = 1
      else copy.positions.probes.edge.braced_dash_offset = 3
      return JSON.stringify(copy)
    })
    for (const field of ['tree', 'brace'] as const) expect(() => change(field)).toThrow('Invalid writer position offset')
  })

  it('rejects line terminators before generating a sigil expression', () => {
    expect(() => project('inline-sigils.json', data => data.replaceAll('"chars": [', '"chars": ["\\n", ')))
      .toThrow('Expected one ASCII mark')
  })

  it('rejects a conflicting hyphen stride or escape offset', () => {
    const change = (field: 'opener' | 'offset') => project('conformance/writer-escape-tables.json', data => {
      type Predicate = { parser_row: string, opener: string, escape_offset: number }
      const copy = JSON.parse(data) as { opener_kinds: { predicates: Predicate[] }[] }
      for (const row of copy.opener_kinds.flatMap(entry => entry.predicates)) {
        if (row.parser_row !== 'hyphen_run') continue
        if (field === 'opener') row.opener = '---'
        else row.escape_offset = 0
      }
      return JSON.stringify(copy)
    })
    expect(() => change('opener')).toThrow('Inconsistent hyphen run')
    expect(() => change('offset')).toThrow('Inconsistent dash placement')
  })

  it.each(['{}', '""'])('rejects a malformed source %s on a literal run', source => {
    expect(() => project('smart-punctuation.json', data => data.replace('"(c)"', source)))
      .toThrow('Invalid smart punctuation source')
  })

  it.each([['(tm)', '()'], ['...', '..?']])('rejects unsupported run shapes even if both sources agree on %s', (from, to) => {
    const changed = () => generateWriterTables(name => {
      const data = readFileSync(new URL('../data/' + name, import.meta.url), 'utf8')
      return data.replaceAll(JSON.stringify(from), JSON.stringify(to))
    })
    expect(changed).toThrow('Inconsistent ellipsis or trademark shape')
  })

  it('rejects a span mark that would split the cell', () => {
    expect(() => project('table-marks.json', data => data.replace('"mark": "<"', '"mark": "|"')))
      .toThrow('Invalid table span marks')
  })

  it.each(['image', 'math_inline', 'literal_text_span', 'rightwards_arrow', 'long_rightwards_arrow'])(
    'checks the repair position of %s against its opener', name => {
      const changed = () => project('conformance/writer-escape-tables.json', data => {
        type Row = { parser_row: string, escape_offset: number, when_glued_target_is_tree_node?: { escape_target: string } }
        const copy = JSON.parse(data) as { opener_kinds: { predicates: Row[] }[] }
        for (const row of copy.opener_kinds.flatMap(entry => entry.predicates)) {
          if (row.parser_row !== name) continue
          if (row.when_glued_target_is_tree_node) row.when_glued_target_is_tree_node.escape_target = '?'
          else row.escape_offset = 0
        }
        return JSON.stringify(copy)
      })
      expect(changed).toThrow(name.endsWith('arrow') ? 'Inconsistent dash placement' : 'Inconsistent glued target')
    })

  it('rejects a conflicting smart source', () => {
    expect(() => project('smart-punctuation.json', data => data.replace('"!="', '"!?"')))
      .toThrow('Inconsistent smart punctuation source')
  })
})
