// carve#7146: the Markdown export writes alignment of a headerless table as 0.1.17 did.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string, smartTypography?: boolean): string =>
  toMarkdown(parse(source), smartTypography === undefined ? {} : { smartTypography }).output

describe('a headerless table keeps its alignment (carve#7146)', () => {
  it('writes the ticket input', () => {
    expect(md('| a |{>} 9  |\n| b |{>} 10 |\n')).toBe('|  |  |\n| --- | ---: |\n| a | 9 |\n| b | 10 |\n')
  })

  it('takes the first cell with an alignment in each column', () => {
    expect(md('|{<} a |\n|{>} b |\n')).toBe('|  |\n| :--- |\n| a |\n| b |\n')
    expect(md('| a | b |\n|{~} c |{>} d |\n')).toBe('|  |  |\n| :---: | ---: |\n| a | b |\n| c | d |\n')
  })

  it('leaves a header row in charge', () => {
    expect(md('|= h |= i |\n|{>} a | 9 |\n')).toBe('| h | i |\n| --- | --- |\n| a | 9 |\n')
  })
})
