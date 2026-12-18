import { describe, expect, it } from 'vitest'
import { carveToHtml } from '../../build/engine-0.1/index.js'
import { render } from '../../src/index.ts'
import { upgrade } from '../src/index.ts'

describe('C2-B-081 note boundaries in the 0.1 replay', () => {
  it.each([
    ['1074', '- +\n[^m]: n\n\t{y}\n\n[^m]\n', '- {%%}\n\n[^m]: n\n\n[^m]\n'],
    ['874', ':: t\n: - [^3]: a\nz\n      # H\n]\n\n[^3]\n',
      ':: t\n: - {% %}\n\n]\n\n[^3]\n\n[^3]: a\nz\n\n  # H\n'],
  ])('%s keeps the original HTML', (_id, source, output) => {
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
    expect(render(output)).toBe(carveToHtml(source))
  })

  it('856 keeps the child outside the term and explains only task presentation', () => {
    const source = '-  [ ] - [^f]: :: t\n          c\n\n[^f]\n'
    const result = upgrade(source)
    expect(result.check).toBe('explained')
    expect(result.output).toBe('- [ ] - c\n\n[^f]\n\n[^f]: :: t\n')
    expect(result.records.map((record) => record.entry)).toContain('U-133')
    expect(render(result.output)).toBe(carveToHtml(source)
      .replace('<li><input', '<li class="task" style="list-style: none"><input')
      .replace('disabled>', 'disabled aria-label="c">'))
  })

  it('984 keeps the attached paragraph and explains only single-item tightness', () => {
    const source = '- first\n\n  [^a]: +\n  flush\n\n  see[^a]\n'
    const result = upgrade(source)
    expect(result.check).toBe('explained')
    expect(result.output).toBe('- first\n\n\n  see[^a]\n\n[^a]: flush\n')
    expect(result.records.map((record) => record.entry)).toContain('U-021')
    expect(render(result.output)).toBe(carveToHtml(source).replace('<p>first</p>', 'first'))
  })
})
