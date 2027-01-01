import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff } from '../public/index.ts'

// C2-H-156, C2-H-158, C2-N-075: an expanded include places the notes section as its blocks would in the main file.

const FILES: Record<string, string> = {
  'notes.crv': '::: footnotes "Notes"\n:::\n',
  'outer.crv': '::: note "Outer"\nx\n:::\n\n{{ notes.crv }}\n',
  'quoted.crv': '> {{ notes.crv }}\n',
}
const includes = {
  file: 'main.crv',
  resolver: ({ path }: { path: string }) => ({ id: path, text: FILES[path] ?? '' }),
}
const html = (source: string): string => render(source, { includes })
const NOTE = '\n[^1]: n\n\n    ::: note "In note"\n    y\n    :::\n'
const PLACED = '<section role="doc-endnotes" aria-labelledby="adm-'
const inline = (source: string): string => source
  .replace('{{ outer.crv }}', '::: note "Outer"\nx\n:::\n\n{{ notes.crv }}')
  .replace('{{ notes.crv }}', '::: footnotes "Notes"\n:::')

describe('a titled footnotes directive in an expanded include', () => {
  it.each([
    ['alone', `a[^1]\n\n{{ notes.crv }}\n${NOTE}`, 1],
    ['behind an admonition', `::: note "A"\nx\n:::\n\na[^1]\n\n{{ notes.crv }}\n\n::: note "B"\nx\n:::\n${NOTE}`, 2],
    ['two levels deep', `a[^1]\n\n{{ outer.crv }}\n${NOTE}`, 2],
    ['behind a directive of the main file', `a[^1]\n\n::: footnotes "Main"\n:::\n\n{{ notes.crv }}\n${NOTE}`, 1],
    ['in front of a directive of the main file', `a[^1]\n\n{{ notes.crv }}\n\n::: footnotes "Main"\n:::\n${NOTE}`, 1],
  ])('reads as in the main file: %s', (_, source, number) => {
    const out = html(source)
    expect(out).toBe(html(inline(source)))
    expect(out).toContain(`${PLACED}${number}"`)
    expect(out).toContain(` id="adm-${number}"`)
    expect(out).not.toContain('aria-label="Footnotes"')
  })

  it('takes the first directive, where the later one places nothing', () => {
    const out = html(`a[^1]\n\n{{ notes.crv }}\n\n::: footnotes "Main"\n:::\n${NOTE}`)
    expect(out).toMatch(/<section role="doc-endnotes" aria-labelledby="adm-1">\s*<p class="admonition-title" id="adm-1">Notes/)
    expect(out).toContain('id="adm-2">In note')
  })

  it('places nothing from an include in a container', () => {
    const out = html(`a[^1]\n\n{{ quoted.crv }}\n${NOTE}`)
    expect(out).toContain('<div class="footnotes">')
    expect(out).toContain('aria-label="Footnotes"')
    expect(out).toContain('id="adm-1">In note')
  })

  it('reads the same in a diff', () => {
    const view = (text: string, write = (source: string) => source) =>
      parse(write(`${text}[^1]\n\n{{ outer.crv }}\n${NOTE}`), { includes })
    const out = renderDiff(view('a'), view('b'))
    expect(out).toBe(renderDiff(view('a', inline), view('b', inline)))
    expect(out).toContain(`${PLACED}2"`)
  })
})
