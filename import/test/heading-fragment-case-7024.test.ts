// Port of 0.1.17 test/markdown-heading-fragments.test.ts to single-file GFM import.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'
import { render } from '../../src/api.ts'

describe('single-file GFM heading fragments (carve#7024)', () => {
  it('rewrites the unique case-only heading fragment and reports the fixup', () => {
    const result = importDocument('# Install Steps\n\n[steps](#install-steps)\n', { from: 'gfm' })
    expect(result.source).toBe('= Install Steps\n\n[steps](#Install-Steps)\n')
    expect(render(result.source)).toBe('<section id="Install-Steps">\n  <h1>Install Steps</h1>\n'
      + '  <p><a href="#Install-Steps">steps</a></p>\n</section>')
    expect(result.diagnostics).toContainEqual({ code: 'link-fragment-case-rewritten', severity: 'hint', channel: 'parse',
      path: '/children/1/children/0',
      message: 'Rewrote link fragment #install-steps to #Install-Steps, the one heading id it matches without regard to case.' })
  })

  it('leaves ambiguous, missing, and exact fragments alone', () => {
    const source = '# Twin\n\n# twin\n\n[x](#TWIN) [missing](#other) [exact](#Twin)\n'
    const result = importDocument(source, { from: 'gfm' })
    expect(result.source).toContain('[x](#TWIN) [missing](#other) [exact](#Twin)')
    expect(result.diagnostics.some(row => row.code === 'link-fragment-case-rewritten')).toBe(false)
  })

  it('keeps an exact raw HTML id ahead of a case-only heading match', () => {
    const result = importDocument('# Install Steps\n\n<a id="install-steps"></a>\n\n[x](#install-steps)\n', { from: 'gfm' })
    expect(result.source).toContain('[x](#install-steps)')
    expect(result.diagnostics.some(row => row.code === 'link-fragment-case-rewritten')).toBe(false)
  })

  it('takes a heading ahead of the generated id of a note, which GitHub names differently (carve#8832)', () => {
    const result = importDocument('# Fn1\n\nnote[^1] [note](#fn1)\n\n[^1]: body\n', { from: 'gfm' })
    expect(result.source).toContain('[note](#Fn1)')
    expect(result.diagnostics.some(row => row.code === 'link-fragment-case-rewritten')).toBe(true)
  })

  it('rewrites a Unicode fragment with its authored spelling', () => {
    const result = importDocument('# Über Uns\n\nSee [a](#über-uns).\n', { from: 'gfm' })
    expect(result.source).toContain('[a](#Über-Uns)')
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'link-fragment-case-rewritten',
      message: 'Rewrote link fragment #über-uns to #Über-Uns, the one heading id it matches without regard to case.' }))
  })

  it('finds a heading inside a quote', () => {
    const result = importDocument('> # Quote Head\n\n[quote](#quote-head)\n', { from: 'gfm' })
    expect(result.source).toContain('[quote](#Quote-Head)')
  })
})
