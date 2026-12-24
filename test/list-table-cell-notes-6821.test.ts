// carve-js#6821: the cells of a list table keep their notes, and the caption is numbered before them (C2-X-083, C2-H-087).
import { describe, expect, it } from 'vitest'
import { details, type ExtensionBundle, listTable } from '../public/extensions.ts'
import { type RenderOptions, renderWithDiagnostics } from '../src/index.ts'

const bundles: ExtensionBundle[] = [listTable(), details()]
const options: RenderOptions = { extensions: bundles.flatMap((entry) => entry.extensions),
  renderers: Object.assign({}, ...bundles.map((entry) => entry.renderers)) as ExtensionBundle['renderers'] }

/** The HTML of `input` without its footnote section, and the text of each note. */
function render(input: string): { body: string, notes: string[] } {
  const { html, diagnostics } = renderWithDiagnostics(input, options)
  expect(diagnostics, input).toEqual([])
  const [body = '', section = ''] = html.split('\n<section role="doc-endnotes"')
  return { body, notes: [...section.matchAll(/<li id="fn\d+">\s*<p>([^<]*)/g)].map((match) => match[1] ?? '') }
}

const mark = (n: number): string => `<a id="fnref${n}" href="#fn${n}" role="doc-noteref"><sup>${n}</sup></a>`

describe('notes in the cells of a list table', () => {
  it('writes the note of the caption first and the note of the cell behind it', () => {
    expect(render('::: list-table "x^[n]"\n- - pre x^[m] post\n:::\n')).toEqual({ body: `<table>
  <caption>x${mark(1)}</caption>
  <tbody>
    <tr><td>pre x${mark(2)} post</td></tr>
  </tbody>
</table>`, notes: ['n', 'm'] })
  })

  it('writes references, cells of several blocks and references inside a link', () => {
    const { body, notes } = render('::: list-table\n- - a[^k]\n\n    b\n  - [q^[z]](/u)\n:::\n\n[^k]: note\n')
    expect(body).toContain(`<td><p>a${mark(1)}</p>\n<p>b</p></td><td><a href="/u">q</a>${mark(2)}</td>`)
    expect(notes).toEqual(['note', 'z'])
  })

  it('names an admonition in a cell by its title', () => {
    expect(render('::: list-table\n- - ::: note "T"\n    :::\n:::\n').body).toContain(`<aside class="admonition note" aria-labelledby="adm-1">
  <p class="admonition-title" id="adm-1">T</p>
</aside>`)
  })

  it('writes the note in the title of a disclosure in a cell', () => {
    const { body, notes } = render('::: list-table "x^[n]"\n- - ::: details "D^[t]"\n    e^[b]\n    :::\n:::\n')
    expect(body).toContain(`<summary>D${mark(2)}</summary>\n  <p>e${mark(3)}</p>`)
    expect(notes).toEqual(['n', 't', 'b'])
  })
})
