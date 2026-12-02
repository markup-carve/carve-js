import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const reference = '<p>Ref<a role="doc-noteref" href="#fn1">1</a></p>'
const list = '<ol><li id="fn1"><p>Note</p></li></ol>'

function imported(body: string): { source: string, codes: string[] } {
  const result = importDocument(`${reference}<section role="doc-endnotes">${body}</section>`, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(diagnostic => diagnostic.code) }
}

describe('HTML endnotes separator position', () => {
  it('keeps a thematic break separated from the list by a heading', () => {
    expect(imported(`<hr><h2>Notes</h2>${list}`)).toEqual({
      source: 'Ref[^1]\n\n***\n\n[^1]: Note\n', codes: [],
    })
  })

  it('keeps a break after ordinary content and before the discarded heading', () => {
    expect(imported(`<p>Intro</p><hr>\n<h3>Notes</h3>\n${list}`)).toEqual({
      source: 'Ref[^1]\n\nIntro\n\n***\n\n[^1]: Note\n', codes: [],
    })
  })

  it('drops only the generated break next to the list', () => {
    expect(imported(`<hr><h2>Notes</h2><hr>${list}`)).toEqual({
      source: 'Ref[^1]\n\n***\n\n[^1]: Note\n', codes: [],
    })
    expect(imported(`<h2>Notes</h2><hr>${list}`)).toEqual({
      source: 'Ref[^1]\n\n[^1]: Note\n', codes: [],
    })
  })

  it('keeps an attributed break next to the list because the generated separator has no attributes', () => {
    expect(imported(`<h2>Notes</h2><hr class="rule">${list}`)).toEqual({
      source: 'Ref[^1]\n\n{.rule}\n***\n\n[^1]: Note\n', codes: [],
    })
  })
})
