import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff } from '../src/index.ts'

// carve-js#6454: a block whose old and new fragments both render nothing writes no line.
describe('renderDiff with blocks that render nothing', () => {
  const followers = ['Text.', '# Head', '- item', '> quote', '|= H |\n| c |', ':: t\n: d', '1. one']
  for (const follower of followers) {
    for (const sections of [true, false]) {
      it(`changed definition before ${JSON.stringify(follower)}, sections ${sections}`, () => {
        const html = renderDiff(parse(`{$a}: x\n\n${follower}\n`), parse(`{$a}: y\n\n${follower}\n`), { sections })
        expect(html).toBe(render(`${follower}\n`, { sections }))
      })
    }
  }
  it('writes no line for a changed definition after the block', () => {
    expect(renderDiff(parse('Text.\n\n{$a}: x\n'), parse('Text.\n\n{$a}: y\n'))).toBe('<p>Text.</p>')
  })
  it('writes no line for each of several changed definitions', () => {
    const html = renderDiff(parse('{$a}: x\n{$b}: p\n\nMid.\n\n{{ $a }} {{ $b }}\n'),
      parse('{$a}: y\n{$b}: q\n\nMid.\n\n{{ $a }} {{ $b }}\n'))
    expect(html).toBe('<p>Mid.</p>\n<p><del class="carve-diff">x</del><ins class="carve-diff">y</ins> ' +
      '<del class="carve-diff">p</del><ins class="carve-diff">q</ins></p>')
  })
})
