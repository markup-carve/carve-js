import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

const findings = (source: string) => lint(source).filter((entry) => entry.code === 'comment-in-reference-label')

describe('carve#6913: lint recognizes a reference label opener', () => {
  it.each([
    '\\[^a %% b]',
    'x ^[^a %% b] y',
    'x ^[a [^b %% c] y',
    '[x\\][a %% b]',
    '\\[x][a %% b]',
    '[x][a %% b\\]',
  ])('does not report a label that the brackets cannot form: %s', (source) => {
    expect(findings(source)).toEqual([])
  })

  it.each([
    '[^a %% b]',
    '[x][a %% b]',
    '\\^[x][a %% b]',
    '\\^[^a %% b]',
    '\\\\[^a %% b]',
    '[x][a \\[ b %% c]',
    '[x\\][^a %% b]',
  ])('keeps reporting a real label: %s', (source) => {
    expect(findings(source)).toHaveLength(1)
  })
})
