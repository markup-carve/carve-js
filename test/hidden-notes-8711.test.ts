// C2-I-089: a note reads the same behind any number of notes that a code span leaves open (carve#8711).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readsPerCharacter } from './support/reads.ts'

const HIDDEN = '^[[^`]]`\n'

describe('a note behind notes that a code span leaves open', () => {
  it.each([7, 8, 40, 198])('%i of them', (times) => {
    const html = render(HIDDEN.repeat(times) + '^[a ^[b]]`\n')
    expect(html.startsWith(`<p>${'^[[^<code>]]</code>\n'.repeat(times)}<a id="fnref1"`)).toBe(true)
    expect(html.split('role="doc-noteref"')).toHaveLength(2)
    expect(html).toContain('<p>a ^[b]<a href="#fnref1"')
  })

  it('reads each repetition of a hidden note and an image as the first', () => {
    const lines = '^[[^`]]^[`\n^[![^[[^][^] %%]\n![[^] %%](u)\n'
    const html = render(lines).trim().slice('<p>'.length, -'</p>'.length)
    expect(render(lines.repeat(3)).trim()).toBe(`<p>${Array(3).fill(html).join('\n')}</p>`)
  })

  it.each([HIDDEN, '^[[^`]]`^[x ^[y]] '])('reads %j a bounded number of times', (lines) => {
    expect(readsPerCharacter(lines.repeat(4000))).toBeLessThan(24)
  })
})
