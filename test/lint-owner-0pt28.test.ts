import { afterEach, expect, it } from 'vitest'
import { lint } from '../lint/lint.ts'

const rule = 'block-opener-overindented'
const suffix = 'and it still opens a thematic break, measured from its own line. Remove the indentation to make the structure explicit, or escape the opener to keep the line as text.'

function warning(source: string, mode: 'data' | 'code' = 'data') {
  process.env.CARVE_LINT_RULES = mode
  return lint(source, { rules: { [rule]: 'on' } }).filter((entry) => entry.code === rule)
}

afterEach(() => { delete process.env.CARVE_LINT_RULES })

it('carve#7089: the 0.1 lint-overindented-spaced-thematic-break assertion names the document', () => {
  const found = warning('  ***\n')
  expect(found).toHaveLength(1)
  expect(found[0]?.range).toEqual({ startOffset: 2, endOffset: 5 })
  expect(found[0]?.message).toBe(`This thematic break is indented 2 columns past the content column of the document, ${suffix}`)
})

it('carve#7090: the 0.1 lint-overindented-spaced-thematic-break footnote assertion still reports at 5:7', () => {
  const source = 'x[^1]\n\n[^1]: n\n\n      ***\n'
  const found = warning(source)
  expect(found).toHaveLength(1)
  expect(found[0]?.range).toEqual({ startOffset: 22, endOffset: 25 })
  expect(found[0]?.message).toBe(`This thematic break is indented 4 columns past the content column of its footnote body, ${suffix}`)
})

it('carve#7089 and #7090: 1000 footnote owner and opener variants retain the 0.1 warning baseline', () => {
  const openers = [['***', 'thematic break'], ['# H', 'heading'], ['> q', 'quote'], ['| a |', 'table']] as const
  for (let index = 0; index < 1000; index++) {
    const key = `n${index % 17}`
    const spaces = 3 + index % 8
    const [opener, kind] = openers[index % openers.length]!
    const source = `x[^${key}]\n\n[^${key}]: n\n\n${' '.repeat(spaces)}${opener}\n`
    const found = warning(source)
    expect(found, source).toHaveLength(1)
    expect(found[0]?.range?.startOffset, source).toBe(source.lastIndexOf(opener))
    expect(found[0]?.message, source).toContain(`This ${kind} is indented ${spaces - 2} column${spaces === 3 ? '' : 's'} past the content column of its footnote body`)
  }
})

it('an opener on the footnote marker line uses the actual content column', () => {
  expect(warning('x[^1]\n\n[^1]: > q\n')).toHaveLength(0)
  expect(warning('x[^1]\n\n[^1]:   > q\n')).toHaveLength(0)
})

it('an overindented opener in a description names its description owner', () => {
  const found = warning(':: term\n: desc\n\n    ***\n')
  expect(found).toHaveLength(1)
  expect(found[0]?.message).toContain('of its description,')
})
