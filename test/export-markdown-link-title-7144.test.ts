// carve#7144: the Markdown export writes title attributes of links and images as 0.1.17 did.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string, smartTypography?: boolean): string =>
  toMarkdown(parse(source), smartTypography === undefined ? {} : { smartTypography }).output

describe('a title attribute is the Markdown title (carve#7144)', () => {
  it('writes the ticket input', () => {
    expect(md('[w](u){title="t"} and ![a](i.png){title="t"}\n')).toBe('[w](u "t") and ![a](i.png "t")\n')
  })

  it('keeps it inside a mark and escapes it', () => {
    expect(md('{^a [w](u){title="t"} b^}\n')).toBe('<sup>a [w](u "t") b</sup>\n')
    expect(md('[w](u){title="a \\"q\\" b"}\n')).toBe('[w](u "a \\"q\\" b")\n')
  })

  it('prefers the inline and the definition title', () => {
    expect(md('[w](u "inline"){title="t"}\n')).toBe('[w](u "inline")\n')
    expect(md('[w][r]{title="t"}\n\n[r]: u "def"\n')).toContain('"def"')
  })
})
