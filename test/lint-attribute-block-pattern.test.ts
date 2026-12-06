import { describe, expect, it } from 'vitest'
import { ATTRIBUTE_BLOCK_SOURCE, attributeBlockPattern, isAttributeBlockPattern } from '../lint/linear-patterns.ts'

function spans(match: RegExpExecArray): object {
  return { index: match.index, text: match[0], groups: { ...match.indices?.groups }, named: { ...match.groups } }
}

describe('linear attribute block matcher for carve#6328', () => {
  it('recognizes only its pinned pattern', () => {
    expect(isAttributeBlockPattern(ATTRIBUTE_BLOCK_SOURCE)).toBe(true)
    expect(isAttributeBlockPattern('\\{[^}]*\\}')).toBe(false)
  })

  it('keeps the quoted and fallback brace alternatives equivalent to the model pattern', () => {
    const pattern = attributeBlockPattern(ATTRIBUTE_BLOCK_SOURCE)
    const regex = new RegExp(ATTRIBUTE_BLOCK_SOURCE, 'gd')
    const alphabet = ['{', '}', '"', "'", '\\', 'a', '\n']
    const inputs = ['{}', '{a}', '{x "a}b"}', '{x "a}b}', '{x \\} y}', '{x\ny}',
      'a {x} {y}', '{{}', '{"}{}', '{x \\q}', '{\\\n{x}}', '{'.repeat(4096)]
    let state = 17
    for (let round = 0; round < 1000; round++) {
      let text = ''
      for (let at = 0, length = round % 21; at < length; at++) {
        state = (state * 1664525 + 1013904223) >>> 0
        text += alphabet[state % alphabet.length]
      }
      inputs.push(text)
    }
    for (const input of inputs) {
      expect([...pattern.matchAll(input)].map(spans), JSON.stringify(input))
        .toEqual([...input.matchAll(regex)].map(spans))
    }
  })
})
