import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { parse, render } from '../src/index.ts'

const roundTrip = (source: string): string =>
  importDocument(render(source, { roundtrip: true }), { from: 'html', rawHtml: true }).source

describe('definition lang key in the ref-attrs carrier (carve#8177)', () => {
  it('C2-A-037, C2-H-225: the authored lang key stays on the definition, not on the reference language', () => {
    const html = '<p><a href="/d" data-carve-ref="r" data-carve-ref-attrs="{.c lang=de}" class="c" lang="de">x</a></p>'
    const result = importDocument(html, { from: 'html', rawHtml: true })
    expect(result.source).toBe('[x][r]\n\n{.c lang=de}\n[r]: /d\n')
    expect(result.diagnostics).toEqual([])
    const [paragraph, definition] = parse(result.source).children
    expect(paragraph).toMatchObject({ children: [{ type: 'link', key: 'r' }] })
    expect(paragraph).not.toHaveProperty('children.0.lang')
    expect(definition).toMatchObject({ type: 'link_reference_definition', attrs: { classes: ['c'], keyValues: [['lang', 'de']] } })
    expect(definition).not.toHaveProperty('lang')
  })

  it.each([
    ['[x][r]\n\n{.c lang=de}\n[r]: /d\n', '[x][r]\n\n{.c lang=de}\n[r]: /d\n'],
    ['[x][r]\n\n{.c :de}\n[r]: /d\n', '[x][r]\n\n{.c :de}\n[r]: /d\n'],
    ['![x][r] [r][] [r]\n\n{k=1 lang=de}\n[r]: /d "T"\n', '![x][r] [r][] [r]\n\n{k=1 lang=de}\n[r]: /d "T"\n'],
    ['[x][r]{.e} and [y][r]{lang=de}\n\n{#i lang=de}\n[r]: /d\n', '[x][r]{.e} and [y][r]\n\n{#i lang=de}\n[r]: /d\n'],
    ['[x][r]{:fr} and [y][r]\n\n{.c lang=de}\n[r]: /d\n', '[x][r]{:fr} and [y][r]{:de}\n\n{.c}\n[r]: /d\n'],
    ['[x][r]{:de} and [y][r]\n\n{.c lang=de :fr}\n[r]: /d\n', '[x][r]{:de} and [y][r]\n\n{.c :fr}\n[r]: /d\n'],
  ])('C2-H-225: %j imports as %j', (source, expected) => {
    expect(roundTrip(source)).toBe(expected)
  })
  it.each([
    ['{lang=de lang=de}', 'lang="de"', '[x][r]\n\n{lang=de}\n[r]: /d\n'],
    ['{lang=de lang=fr}', 'lang="fr"', '[x][r]\n\n{lang=fr}\n[r]: /d\n'],
    ['{K=1 k=2}', 'k="2"', '[x][r]\n\n{K=2}\n[r]: /d\n'],
  ])('C2-A-035: a repeated key of the carrier %s keeps its last value', (carrier, held, expected) => {
    const html = `<p><a href="/d" data-carve-ref="r" data-carve-ref-attrs="${carrier}" ${held}>x</a></p>`
    expect(importDocument(html, { from: 'html', rawHtml: true }).source).toBe(expected)
  })
})
