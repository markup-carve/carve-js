import { describe, expect, it } from 'vitest'
import { carveToHtml } from '../../build/engine-0.1/index.js'
import { render } from '../../src/index.ts'
import { upgrade } from '../src/index.ts'

describe('C2-B-081 note boundaries in the 0.1 replay', () => {
  it.each([
    ['1074', '- +\n[^m]: n\n\t{y}\n\n[^m]\n', '- {%%}\n\n[^m]: n\n\n[^m]\n'],
    ['874', ':: t\n: - [^3]: a\nz\n      # H\n]\n\n[^3]\n',
      '[^3]: a\nz\n\n  # H\n\n:: t\n: - {% %}\n\n]\n\n[^3]\n'],
  ])('%s keeps the original HTML', (_id, source, output) => {
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
    expect(render(output)).toBe(carveToHtml(source))
  })

  it('keeps the moved definition even when it has no reference yet', () => {
    const source = ':: t\n: - [^3]: a\nz\n      # H\n]\n'
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(result.output).toContain('[^3]: a\nz\n\n  # H')
    expect(render(result.output)).toBe(carveToHtml(source))
  })

  it.each([
    ['😀\n\n_u_\n\n', '', '{_u_}', 'U-065'],
    ['{{ foo.md }}\n\n', '', '{{ foo.md }}', 'U-011'],
    ['', '\n> [^b]: abc\n> def\n', '[^b]: abc\ndef', 'U-038'],
    ['', '\n- [^c]: ```\n\nafter\n\ntail\n', 'after\n\ntail', 'U-038'],
    ['', '\n- [^b]: keep\n\n[^b]: drop\n', '[^b]: keep', 'U-038'],
  ])('preserves independent source around the move %j %j', (before, after, kept, entry) => {
    const source = before + ':: t\n: - [^3]: a\nz\n      # H\n]\n\n[^3]\n' + after
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(result.output).toContain(kept)
    expect(result.records.map((record) => record.entry)).toContain(entry)
    expect(render(result.output)).toBe(carveToHtml(source))
    if (after.includes('drop')) expect(result.output.indexOf(kept)).toBeLessThan(result.output.indexOf('[^b]: drop'))
  })

  it('856 keeps the child outside the term and explains only task presentation', () => {
    const source = '-  [ ] - [^f]: :: t\n          c\n\n[^f]\n'
    const result = upgrade(source)
    expect(result.check).toBe('explained')
    expect(result.output).toBe('[^f]: :: t\n\n- [ ] - c\n\n[^f]\n')
    expect(result.records.map((record) => record.entry)).toContain('U-133')
    expect(render(result.output)).toBe(carveToHtml(source)
      .replace('<li><input', '<li class="task" style="list-style: none"><input')
      .replace('disabled>', 'disabled aria-label="c">'))
  })

  it('984 keeps the attached paragraph and explains only single-item tightness', () => {
    const source = '- first\n\n  [^a]: +\n  flush\n\n  see[^a]\n'
    const result = upgrade(source)
    expect(result.check).toBe('explained')
    expect(result.output).toBe('[^a]: flush\n\n- first\n\n\n  see[^a]\n')
    expect(result.records.map((record) => record.entry)).toContain('U-021')
    expect(render(result.output)).toBe(carveToHtml(source).replace('<p>first</p>', 'first'))
  })
})
