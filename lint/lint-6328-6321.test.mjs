import { describe, expect, it } from 'vitest'
import cases from '../data/conformance/clause-cases.json' with { type: 'json' }
import { lint } from './lint.ts'
import { attributeScanText } from './inline-source-facts.ts'

const selected = new Set([
  'CC-3054', 'CC-3055', 'CC-3056', 'CC-3057', 'CC-3058', 'CC-3059', 'CC-3060',
  'CC-3061', 'CC-3062', 'CC-3063', 'CC-3064', 'CC-3065', 'CC-3066', 'CC-3067',
  'CC-3068', 'CC-3074', 'CC-3075', 'CC-3076', 'CC-3077', 'CC-3078', 'CC-3079',
  'CC-3080', 'CC-3081', 'CC-3082', 'CC-3083', 'CC-3084', 'CC-3091', 'CC-3092',
  'CC-3093', 'CC-3097', 'CC-3098', 'CC-3101', 'CC-3102', 'CC-3114',
  'CC-3115', 'CC-3116', 'CC-3251', 'CC-3252', 'CC-3253', 'CC-3254', 'CC-3255', 'CC-3256',
])

const rules = new Set(['inline-attribute-as-text', 'slash-emphasis-across-lines'])

function location(source, offset) {
  const before = Buffer.from(source).subarray(0, offset).toString('utf8').split('\n')
  return [before.length, Array.from(before.at(-1) ?? '').length + 1]
}

describe('carve#6328 and carve#6321 pinned lint cases', () => {
  for (const entry of cases.cases.filter((item) => selected.has(item.id))) {
    it(entry.id, () => {
      const actual = lint(entry.input).filter((finding) => rules.has(finding.code)).map((finding) => {
        const [line, column] = location(entry.input, finding.range.startOffset)
        const [endLine, endColumn] = location(entry.input, finding.range.endOffset)
        return { code: finding.code, line, column, endLine, endColumn,
          channel: finding.channel, severity: finding.severity }
      })
      const expected = (entry.expected.diagnostics ?? []).filter((finding) => rules.has(finding.code))
        .map(({ code, line, column, endLine, endColumn, channel, severity }) =>
          ({ code, line, column, endLine, endColumn, channel, severity }))
      expect(actual).toEqual(expected)
    })
  }
})

describe('inline attribute source boundaries', () => {
  it('does not warn for braces inside the parsed outer link destination', () => {
    const source = '[a [b](u)](/dest/[span]{#café}/x](y))'
    expect(lint(source).filter((finding) => finding.code === 'inline-attribute-as-text')).toEqual([])
  })

  it('does not pair a bracket across an editorial comment', () => {
    const source = '{# [x #}]{#café}'
    expect(lint(source).filter((finding) => finding.code === 'inline-attribute-as-text')).toEqual([])
  })

  it('does not pair a bracket across inline code', () => {
    expect(lint('`[x`]{#café}').filter((finding) => finding.code === 'inline-attribute-as-text')).toEqual([])
  })

  it('still warns after a parsed link with nested label content', () => {
    const source = '[a [b](u)](dest){#café}'
    expect(lint(source).filter((finding) => finding.code === 'inline-attribute-as-text')).toHaveLength(1)
  })

  it('ends an unmatched quoted attribute at the final brace for sibling hosts and quotes', () => {
    const cases = [
      ['[x]{key="foo}bar}', [3, 17]],
      ["[x]{key='foo}bar}", [3, 17]],
      ['[x]{key="foo}bar}baz}', [3, 21]],
      ['> [x]{key="foo}bar}', [5, 19]],
      ['- [x]{key="foo}bar}', [5, 19]],
      ['[x]{key="foo\\}bar}', [3, 18]],
      ['[x]{key="foo}bar\\}', [3, 18]],
      ['[x]{key="foo}bar}\\', [3, 17]],
      ['[x]{key="foo} `"` tail}', [3, 23]],
      ['[x]{key="foo}bar\rbaz}', [3, 21]],
      ['[x]{key="a}b}c"', [3, 11]],
    ]
    for (const [source, expected] of cases) {
      const ranges = lint(source).filter((finding) => finding.code === 'inline-attribute-as-text')
        .map((finding) => [finding.range.startOffset, finding.range.endOffset])
      expect(ranges, source).toEqual([expected])
    }
  })

  it('keeps the original link host when the range scans another quote', () => {
    const [finding] = lint('[x](u){key="foo}').filter((entry) => entry.code === 'inline-attribute-as-text')
    expect(finding.message).toContain('follows a link')
  })

  it('masks parsed destinations when lines are requested out of order', () => {
    const records = [
      { type: 'link', start: 0, end: 6, tail_start: 4, text: '[x](u)' },
      { type: 'link', start: 15, end: 21, tail_start: 19, text: '[x](v)' },
    ]
    const first = '[x](u){#café}'
    const second = '[x](v){#café}'
    const maskedFirst = attributeScanText(first, 0, records)
    expect(attributeScanText(second, 15, records)).toBe('[x](\0\0{#café}')
    expect(attributeScanText(first, 0, records)).toBe(maskedFirst)
    expect(maskedFirst).toBe('[x](\0\0{#café}')
  })

  it('scans many reference links without inventing destination spans', () => {
    const source = `${'[x][id] '.repeat(256)}{#café}\n\n[id]: /url`
    expect(lint(source).filter((finding) => finding.code === 'inline-attribute-as-text')).toEqual([])
  })
})
