// C2-W-024, C2-W-088: a lazy line that starts with a list marker is written escaped at the content column of its
// footnote, whatever characters the label of the footnote holds (carve-js#6744).
import { describe, expect, it } from 'vitest'
import { format, render } from '../src/index.ts'

const CONTENTS = [
  ['*a\n- b*', '*a\n  \\- b*'],
  ['*a\n1. b*', '*a\n  1\\. b*'],
  ['[a\n- b](x)', '[a\n  \\- b](x)'],
  ['{*a\n- b*}', '*a\n  \\- b*'],
  ['*a\n- - b*', '*a\n  \\- \\- b*'],
] as const

describe.each(['e', 'é', '😀', 'a 😀 é', '漢字'])('a footnote with the label %s', (label) => {
  it.each(CONTENTS)('escapes the marker of %j', (content, written) => {
    const source = `[^${label}]: ${content}\n`
    expect(format(source)).toBe(`[^${label}]: ${written}\n`)
    expect(render(format(source))).toBe(render(source))
  })
})
