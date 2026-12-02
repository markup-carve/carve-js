import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const reference = '<p>Ref<a role="doc-noteref" href="#fn1">1</a></p>'
const list = '<ol><li id="fn1"><p>Note</p></li></ol>'
const imported = (section: string): { source: string, codes: string[] } => {
  const result = importDocument(`${reference}<section role="doc-endnotes">${section}</section>`, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

describe('carve#7327: ordinary content in an HTML endnotes section', () => {
  it('keeps the paragraph before the separator and note list', () => {
    expect(imported(`<p>Visible</p><hr>${list}`)).toEqual({
      source: 'Ref[^1]\n\nVisible\n\n[^1]: Note\n', codes: [],
    })
  })

  it('keeps ordinary blocks on both sides of the list in order', () => {
    expect(imported(`<p>Before</p><hr>${list}<p>After</p>`)).toEqual({
      source: 'Ref[^1]\n\nBefore\n\nAfter\n\n[^1]: Note\n', codes: [],
    })
  })

  it('drops the renderer heading but keeps a following paragraph', () => {
    expect(imported(`<h2>Notes</h2><p>Visible</p><hr>${list}`)).toEqual({
      source: 'Ref[^1]\n\nVisible\n\n[^1]: Note\n', codes: [],
    })
  })

  it('keeps content ahead of a titled note placement', () => {
    expect(imported(`<p class="admonition-title">Notes</p><p>Visible</p><hr>${list}`)).toEqual({
      source: 'Ref[^1]\n\nVisible\n\n::: footnotes "Notes"\n\n:::\n\n[^1]: Note\n', codes: [],
    })
  })
})
