// Port of the tab wrapper assertions in 0.1.17 test/a-derived-accessible-name-does-not-come-back.test.ts.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

describe('generated container names (carve-js#5827)', () => {
  it.each([
    ['tabs', 'Tabs', 'tabsGroup'],
    ['code-group', 'Code examples', 'codeGroup'],
  ])('drops the generated %s label', (kind, label, key) => {
    const html = `<div class="${kind}" aria-label="${label}">x</div>`
    const source = `::: ${kind}\nx\n:::\n`
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
    const translated = importDocument(`<div class="${kind}" aria-label="Eigen">x</div>`,
      { from: 'html', labels: { [key]: 'Eigen' } })
    expect(translated.source).toBe(source)
    expect(translated.diagnostics).toEqual([])
    expect(importDocument(`<div class="${kind}" aria-label="Authored">x</div>`, { from: 'html' }).source)
      .toContain('aria-label=Authored')
  })

  it('keeps a label when tabs is a secondary class', () => {
    const html = '<div class="foo tabs" aria-label="Tabs">x</div>'
    expect(importDocument(html, { from: 'html' }).source)
      .toBe('{.tabs aria-label=Tabs}\n::: foo\nx\n:::\n')
  })
})
