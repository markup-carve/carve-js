import { describe, expect, it } from 'vitest'
import { ATTRIBUTE_BLOCK_SOURCE, attributeBlockPattern } from '../lint/linear-patterns.ts'
import { perfIt } from './helpers/scaling.ts'

function spans(match: RegExpExecArray): object {
  return { index: match.index, text: match[0], groups: { ...match.indices?.groups } }
}

function matches(input: string): object[] {
  return [...attributeBlockPattern(ATTRIBUTE_BLOCK_SOURCE).matchAll(input)].map(spans)
}

describe('attribute block matcher: an unmatched quote runs to the line end (carve#7696)', () => {
  it('matches the model RegExp on the unmatched-quote branch', () => {
    const regex = new RegExp(ATTRIBUTE_BLOCK_SOURCE, 'gd')
    const alphabet = ['{', '}', '"', "'", '\\', 'a', ' ', '\n', '{"', '"}', "'}", '{k="', '\\"']
    const inputs = ['[x]{key="foo} [y]{#bad%}', 'a {k="x} [y]{#bad%}', '{"a}\\', '{"a\\}', '{"a}"b}', "{'a}\"b}",
      '{"a} b\n', '{"a}\n{"b}', '{"}"{"}"', '{"a{"a{"a', '{"a}{"a}{"a}']
    let state = 29
    for (let round = 0; round < 20000; round++) {
      let text = ''
      for (let at = 0, length = round % 33; at < length; at++) {
        state = (state * 1664525 + 1013904223) >>> 0
        text += alphabet[state % alphabet.length]
      }
      inputs.push(text)
    }
    for (const input of inputs) {
      expect(matches(input), JSON.stringify(input)).toEqual([...input.matchAll(regex)].map(spans))
    }
  })

  perfIt('stays linear on 64 KiB lines that make the RegExp quadratic', () => {
    const size = 64 * 1024
    for (const unit of ['{"a', '{"}"', "{'}'", '{"}"{', '{\'"}', '{"a}', '{\\"}']) {
      const line = unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
      const pattern = attributeBlockPattern(ATTRIBUTE_BLOCK_SOURCE)
      const started = performance.now()
      let count = 0
      for (const _ of pattern.matchAll(line)) count++
      const elapsed = performance.now() - started
      expect(elapsed, `${JSON.stringify(unit)}: ${count} matches in ${elapsed.toFixed(1)} ms`).toBeLessThan(250)
    }
  })
})
