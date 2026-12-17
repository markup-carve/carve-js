// C2-W-162: the plus-attach fix writes the exact plus-free slice and never changes the reading of a plus after it.
import { describe, expect, it } from 'vitest'
import { fixSource } from '../lint/fix.ts'
import { encodeTree, parse } from '../src/index.ts'

const tree = (source: string): string => encodeTree(parse(source)).replace(/"pos":\{[^}]*\},?/g, '')

describe('plus-attach fix', () => {
  it.each([
    ['- +\ntext\n', '- text\n'],
    ['- a\n+\ntext\n', '- a\n\n  text\n'],
    ['- Step\n+\n* first\n* +\n- Next\n', '- Step\n\n  * first\n  * \\+\n- Next\n'],
    ['> a\n+\n- +\n', '> a\n>\n> - +\n'],
  ])('rewrites %j to its plus-free form', (source, fixed) => {
    expect(fixSource(source, { rules: { 'plus-attach': 'on' } }).output).toBe(fixed)
  })

  it('leaves a plus form whose rewrite would turn the refused plus below it effective', () => {
    // The `+` on line 3 stands below a line of quote marks, so it is text; after `- >` it would attach.
    const source = '- +\n>\n+\n> b\n'
    const output = fixSource(source, { rules: { 'plus-attach': 'on' } }).output
    expect(tree(output)).toBe(tree(source))
  })
})
