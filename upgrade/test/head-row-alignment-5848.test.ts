import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'
import { render as render02 } from '../../src/index.ts'

// Port of carve-php 0.1.18 tests/TestCase/Parser/AHeadRowAlignmentPrecedenceTest.php: the 0.1 HTML of each row of its
// fixture, tests/fixtures/head_row_alignment_precedence.json, is kept by the upgraded source (carve-js#5848).
const rows = JSON.parse(readFileSync(join(import.meta.dirname, 'head-row-alignment-precedence-0.1.json'), 'utf8')) as
  { id: string, source: string, html: string }[]
const flat = (html: string): string => html.replace(/\s+/g, ' ').replace(/ ?(<[^>]+>) ?/g, '$1').trim()

describe('U-055, U-056: the alignment of a separator row stays on its column', () => {
  it.each(rows)('$id', ({ source, html }) => {
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(flat(render02(result.output))).toBe(html)
  })

  it('writes the alignment into the head cell, and onto the body cells under a span mark', () => {
    expect(upgrade('| a |= b |\n|-- |:-- |\n| 1 | 2 |\n').output).toBe('|= a |={<} b |\n| 1 | 2 |\n')
    expect(upgrade('|< a |= b |\n|-- |:-- |\n| 1 | 2 |\n').output).toBe('|={<} a |={<} b |\n| 1 | 2 |\n')
    expect(upgrade('| A | < |\n|---|:--|\n| 1 | 2 |\n').output).toBe('|= A |= < |\n| 1 |{<} 2 |\n')
  })

  it('moves a braced span mark onto the covered cells once', () => {
    for (const source of ['| A |{>} < |\n|---|---|\n| 1 | 2 |\n', '| A |{<} < |\n|---|:--|\n| 1 | 2 |\n']) {
      const result = upgrade(source)
      expect(result.check).toBe('pass')
      expect(result.output.match(/\{[<>]\}/g)).toHaveLength(1)
    }
  })
})
