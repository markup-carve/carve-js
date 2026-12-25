import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'
import { writtenAs } from './support/written-as.ts'

function imported(html: string): { source: string, losses: ReturnType<typeof importDocument>['diagnostics'] } {
  const result = importDocument(html, { from: 'html' })
  return { source: result.source, losses: result.diagnostics.filter((entry) => entry.channel === 'render-loss') }
}

describe('C2-W-088: the kind rescue repeats the requested repairs and forms (carve#7876)', () => {
  it('takes the row-five backslash the fallback asks for on the second line', () => {
    const result = imported('<p><strong>a &lt;/#x*}&gt; b</strong>\n<strong>a &lt;/#x*}&gt; b</strong></p>')
    expect(result.source).toEqual(writtenAs('{*a \\</\\#x\\*}> b*}\n{*a \\</\\#x\\*}> b*}\n'))
    expect(result.losses).toEqual([])
  })

  // carve#7900 (ruling B): row five escapes the slash in the bulk candidate, so the strong keeps its bare form.
  it('escapes the slash the bare parse closes the emphasis at, in the bulk candidate', () => {
    const result = imported('<p><em><strong>&lt;/#h&gt;a</strong></em> b</p>')
    expect(result.source).toBe('/*\\<\\/\\#h>a*/ b\n')
    expect(result.losses).toEqual([])
  })

  it('escapes a brace before an attribute-shaped run in a repeated round', () => {
    const result = imported('<p><kbd>x</kbd>\n[<strong>Ctrl</strong>+C]{<span class="tag"><strong>#copy</strong></span> .k}</p>')
    expect(result.losses).toEqual([])
    expect(result.source).toContain('\\[*Ctrl*+C]\\{#copy .k}')
  })

  it('escapes the last brace inside an emphasis that reads on past its closer', () => {
    const result = imported('<p><em>_a_{t=“</em>”{.c} b*{t=c/}</p>')
    // carve#7900 (ruling B): row one places this backslash in the bulk candidate, so the emphasis stays bare.
    expect(result.source).toBe('/\\_a_\\{t=“/”{.c} b\\*{t=c/}\n')
    expect(result.losses).toEqual([])
  })

  it('writes a braced strong around a closer on both lines', () => {
    const result = imported('<p><strong>a*/</strong> b*/\n<strong>a*/</strong> b*/</p>')
    // carve#7900 (ruling B): the braced form comes before the kinds, so the slash needs no backslash.
    expect(result.source).toBe('{*a*/*} b*/\n{*a*/*} b*/\n')
    expect(result.losses).toEqual([])
  })
})
