import { describe, expect, it } from 'vitest'
import { pairedMarks } from '../src/pair-marks.ts'
import { lint } from '../lint/lint.ts'
import { format } from '../src/format.ts'

describe('C2-I-050 joined bare marks', () => {
  it('skips joined openers and closers for all three legacy marks', () => {
    for (const [mark, id] of [['_', 'deprecated-bare-underline'], ['~', 'deprecated-bare-strike'], ['=', 'deprecated-bare-highlight']] as const) {
      for (const join of ['\u0301', '\ufe0f', '\u200d']) {
        const ranges: [number, number][] = []
        pairedMarks(`${mark}a${mark}${join}b${mark}`, mark, id, (start, end) => ranges.push([start, end]))
        expect(ranges).toEqual([[0, `${mark}a${mark}${join}b${mark}`.length]])
        const opener: [number, number][] = []
        pairedMarks(`${mark}${join}a${mark}`, mark, id, (start, end) => opener.push([start, end]))
        expect(opener).toEqual([])
      }
    }
  })
  it('reports the complete corpus-row pair', () => {
    const found = lint('~a~\u200db~\n', { upgrade: true }).find((entry) => entry.code === 'deprecated-bare-strike')
    expect(found?.range).toBeDefined()
  })
  it('keeps a later pair when an earlier candidate cannot open', () => {
    for (const [source, start] of [['\\~foo ~bar~', 6], ['a~x ~bar~', 4], ['~ x ~bar~', 4]] as const) {
      const ranges: [number, number][] = []
      pairedMarks(source, '~', 'deprecated-bare-strike', (from, to) => ranges.push([from, to]))
      expect(ranges).toEqual([[start, source.length]])
    }
  })
  it('does not start a legacy pair inside a longer delimiter run', () => {
    const ranges: [number, number][] = []
    pairedMarks('~~a~', '~', 'deprecated-bare-strike', (from, to) => ranges.push([from, to]))
    expect(ranges).toEqual([])
  })
})

describe('carve#8109: operator equals marks are not bare highlight delimiters', () => {
  it.each([
    'a<=>b, x <=> y',
    'f >=> g, f <=< g, x =>= y',
    'a =>b= c',
    'a =b=> c',
  ])('keeps %j as typed and reports no highlight pair', (line) => {
    const source = `${line}\n`
    expect(format(source)).toBe(source)
    expect(lint(source, { upgrade: true }).filter((entry) => entry.code === 'deprecated-bare-highlight')).toEqual([])
  })

  it('skips an operator closer and still reports the next ordinary pair', () => {
    const source = 'a =b=> c\n\nx =h= c\n'
    expect(lint(source, { upgrade: true }).filter((entry) => entry.code === 'deprecated-bare-highlight')
      .map((entry) => entry.range?.startOffset)).toEqual([12])
    expect(format('x =h= c\n')).toBe('x \\=h= c\n')
  })

  it('checks operator neighbors across autolink and cross-reference boundaries', () => {
    for (const source of ['=a=<https://example.com>\n', '<https://example.com>=a=\n', '=a=</#ref>\n', '</#ref>=a=\n']) {
      expect(lint(source, { upgrade: true }).filter((entry) => entry.code === 'deprecated-bare-highlight')).toEqual([])
      expect(format(source)).toBe(source)
    }
  })

  it('escapes a real pair after an attributed autolink', () => {
    const source = '<https://a.b>{.c}=h=\n'
    expect(lint(source, { upgrade: true }).filter((entry) => entry.code === 'deprecated-bare-highlight')).toHaveLength(1)
    expect(format(source)).toBe('<https://a.b>{.c}\\=h=\n')
  })
})
