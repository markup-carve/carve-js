// Port of the 0.1.17 fixture test/fixtures/djot-note-metadata.json (read by test/djot-note-metadata.test.ts):
// a block attribute line before a fence closer applies to the next block and never loses the closer.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const html = (input: string) => render(importDocument(input, { from: 'djot' }).source)

describe('Djot attribute line before a fence closer (carve-js#5840)', () => {
  it.each(['e.g. text', 'Note. text', 'x'])('imports the list div and the attributed paragraph: %s', text => {
    for (const gap of ['\n', '']) {
      const result = importDocument(`- ::: w\n${gap}  {.c}\n  :::\n${text}\n`, { from: 'djot' })
      expect(result.diagnostics).toEqual([])
      expect(render(result.source)).toBe(
        `<ul>\n  <li>\n    <div class="w">\n\n    </div>\n  </li>\n</ul>\n<p class="c">${text}</p>`)
    }
  })

  it('keeps the rest of the document after a top-level div', () => {
    expect(html('::: w\n{.c}\n:::\nA\n')).toBe('<div class="w">\n\n</div>\n<p class="c">A</p>')
  })

  it('keeps the closer inside a quoted list', () => {
    expect(html('> - ::: w\n>   {.c}\n>   :::\n> A\n')).toBe(
      '<blockquote>\n  <ul>\n    <li>\n      <div class="w">\n\n      </div>\n    </li>\n  </ul>\n  <p class="c">A</p>\n</blockquote>')
  })

  it('still drops attributes before a blank source line (djot.js df32bf3)', () => {
    expect(html('{#id}\n\nA\n')).toBe('<p>A</p>')
    expect(html('> {.c}\n>\n> A\n')).toBe('<blockquote><p>A</p></blockquote>')
  })
})
