import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { generateWriterTables } from '../scripts/generate-writer-tables.ts'
import { BARE_MARKS, BRACED_MARKS, BRACED_NODES } from '../src/inline-tables.ts'
import { CLOSING_MARKS } from '../src/write-closing-marks.ts'
import {
  AFTER_CODE_MARKS, BLOCK_BRACED_MARKS, BRACED_CLOSER, BRACED_PAIR, canCloseBare, canOpenBare, DELIMITER_CODES,
  isBareCode, isBareMark, MARK, needsAttributeQuote, OPEN_BRACE, TEXT_OPENER_CODES,
} from '../src/write-tables.ts'

describe('C2-W-093 delimiter projections', () => {
  it('uses the parser marks for opening, pairing and closing', () => {
    for (const [index, node] of BRACED_NODES.entries()) {
      const mark = BRACED_MARKS[index]!
      expect(CLOSING_MARKS.get(node)).toBe(mark)
      expect(BRACED_CLOSER.test(mark + '}')).toBe(true)
      expect(BRACED_PAIR.test('{' + mark)).toBe(BARE_MARKS.includes(mark))
    }
    for (let code = 0; code < 128; code++) {
      const char = String.fromCharCode(code)
      expect(isBareCode(code)).toBe(BARE_MARKS.includes(char))
      expect(isBareMark(char)).toBe(isBareCode(code))
      expect(Boolean(DELIMITER_CODES[code])).toBe(char === OPEN_BRACE || BRACED_MARKS.includes(char))
      if (DELIMITER_CODES[code]) expect(TEXT_OPENER_CODES[code]).toBe(1)
    }
    expect(isBareMark('')).toBe(false)
    expect(isBareMark(undefined)).toBe(false)
  })

  it('tests each boundary independently, including spaces, word characters and missing neighbors', () => {
    for (const word of [65, 48, 0x3b1]) {
      for (const space of [32, 9, 0xa0, -1]) {
        expect(canOpenBare(space, word)).toBe(true)
        expect(canCloseBare(space, word)).toBe(false)
        expect(canOpenBare(word, space)).toBe(false)
        expect(canCloseBare(word, space)).toBe(true)
      }
    }
    expect(canOpenBare(33, 33)).toBe(true)
    expect(canCloseBare(33, 33)).toBe(true)
  })

  it('keeps attribute keys and the raw inline suffix available to the brace dispatcher', () => {
    expect(BLOCK_BRACED_MARKS).not.toContain(MARK.underline)
    expect(BLOCK_BRACED_MARKS).toContain(MARK.highlight)
    expect(AFTER_CODE_MARKS).toBe(BLOCK_BRACED_MARKS.replace(MARK.highlight, ''))
    for (const char of ' \t"\'\\|}') expect(needsAttributeQuote(char.charCodeAt(0))).toBe(true)
    expect(needsAttributeQuote(65)).toBe(false)
  })

  it('rejects parser and writer rows that disagree on a bare opening boundary', () => {
    expect(() => generateWriterTables(file => {
      const data = readFileSync(new URL('../data/' + file, import.meta.url), 'utf8')
      return file === 'inline-delimiters.json' ? data.replace('not_word_character', 'not_whitespace') : data
    })).toThrow('Inconsistent bare delimiter')
  })
})

describe('writer delimiter data validation', () => {
  const read = (file: string) => readFileSync(new URL('../data/' + file, import.meta.url), 'utf8')

  it('preserves canonical quoting with reordered quotes and equivalent character ranges', () => {
    const generated = generateWriterTables(file => {
      if (file !== 'attribute-block.json') return read(file)
      const data = JSON.parse(read(file)) as { shapes: { name: string, quotes?: string[], shape: { excluded?: string[] } }[] }
      for (const row of data.shapes) {
        row.quotes?.reverse()
        if (row.shape.excluded) row.shape.excluded.splice(-2, 2, '|-}')
      }
      return JSON.stringify(data)
    })
    expect(generated).toBe(generateWriterTables(read))
  })

  it('rejects swapped delimiter nodes even when their set of marks stays unchanged', () => {
    expect(() => generateWriterTables(file => {
      if (file !== 'inline-delimiters.json') return read(file)
      const data = JSON.parse(read(file)) as { delimiters: { name: string, node: keyof typeof MARK }[] }
      for (const row of data.delimiters) {
        if (row.name === 'strong_braced') row.node = 'emphasis'
        if (row.name === 'emphasis_braced') row.node = 'strong'
      }
      return JSON.stringify(data)
    })).toThrow('Inconsistent delimiter node mapping')
  })
})
