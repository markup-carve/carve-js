import { describe, expect, it } from 'vitest'
import { modelPattern } from '../lint/model-pattern.ts'
import { lint } from '../public/index.ts'

describe('line characters in lint patterns (#6623)', () => {
  it.each(['\r', '\u2028', '\u2029'])('keeps %j inside a quoted definition label', separator => {
    const label = '[a' + separator + 'b]:'
    expect(lint('> ' + label + ' u')).toMatchObject([{
      code: 'definition-in-container',
      range: { startOffset: 2, endOffset: 2 + Buffer.byteLength(label) },
    }])
  })

  it.each(['\n', '\r\n'])('stops at %j inside a quoted label', separator => {
    expect(lint('> [a' + separator + 'b]: u').map(entry => entry.code)).not.toContain('definition-in-container')
  })

  it.each(['\r', '\u2028', '\u2029'])('keeps %j in the description separator candidate', separator => {
    const source = '- :: t\n  : d\n: ' + separator + 'x\n'
    expect(lint(source).map(entry => entry.code)).toEqual([
      'block-opener-without-blank-line', 'description-separator-below-content-column',
    ])
  })

  it('distinguishes wildcard dots from escaped dots and class members', () => {
    expect(modelPattern(String.raw`\.[.\]]\\.\[.`)).toBe(String.raw`\.[.\]]\\[^\n]\[[^\n]`)
  })
})
