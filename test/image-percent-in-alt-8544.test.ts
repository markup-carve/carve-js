// C2-I-074 with C2-I-024 and C2-I-077: the alt text of an image that forms is source, so no line comment starts in it
// and none cuts a label there (carve#8544, carve#8550, carve-js#6754).
import { describe, expect, it } from 'vitest'
import { acquireInlineState, lint, parse, releaseInlineState, render, writeWithDiagnostics } from '../src/index.ts'
import { scanTokens } from '../src/inline-scan.ts'

const html = (source: string): string => render(parse(source))
const codes = (source: string): string[] => lint(source).map((entry) => entry.code)

describe('percent signs in the alt text of an image', () => {
  it('keeps an image that stands inside another image', () => {
    const alt = '[^a %%]\n![b %%](v)\n'
    expect(html(`![${alt}](u)`)).toBe(`<p><img src="u" alt="${alt}"></p>`)
  })

  it.each([
    ['![^[ %%[^]]][]', '^[ %%[^]]'],
    ['![ %%^[\n[^][^][]', ' %%^[\n[^][^'],
    ['![ %%^[[^][^][]', ' %%^[[^][^'],
    ['![^[ %[^ %%]]][]', '^[ %[^ %%]]'],
  ])('reads %j as one collapsed reference', (source, alt) => {
    expect(parse(source).children).toMatchObject([
      { type: 'paragraph', children: [{ type: 'image', alt, refForm: 'collapsed' }] },
    ])
    expect(html(source)).toBe(`<p>${source}</p>`)
    expect(codes(source)).toEqual(['unresolved-reference-link'])
  })

  it.each(['a [^ %% b] c', 'a [x][k[ %% ] c', 'a [x][k %% b] c', 'a ![x][k[ %% ] c'])('cuts no label in %j', (alt) => {
    const image = `<img src="u" alt="${alt}">`
    expect(html(`![${alt}](u)`)).toBe(image)
    expect(html(`x ![${alt}](u)`)).toBe(`<p>x ${image}</p>`)
    expect(codes(`![${alt}](u)`)).toEqual([])
  })

  it('keeps a note in a note that rests on a label of an image that fails', () => {
    const source = 'x ![ ^[outer ^[note] [^a {% %%]] %}'
    expect(html(source)).toBe(html(source.replace('![', '\\!\\[')))
  })

  it('lets a label take the bracket that would close the image', () => {
    expect(html('![a [^ %% ](u)')).toBe('<p>![a [^</p>')
  })

  it("cuts the image's own label", () => {
    expect(html('![a][b %% c]')).toBe('<p>![a][b</p>')
  })

  it.each([1, 6, 20])('reads a comment behind %i openers whose label takes the last one', (count) => {
    const openers = '![a [^'.repeat(count)
    // With other text for the `%%` the last label is a footnote reference and no image forms (carve#8616).
    expect(html(`x ${openers}![ %% ](u)`)).toBe(`<p>x ${openers}![</p>`)
    expect(html(`x ${openers} %% b`)).toBe(`<p>x ${openers}</p>`)
  })

  it.each([1, 4, 9, 20, 40])('keeps an image behind %i lines whose comments follow an open image', (count) => {
    const image = '<img src="u" alt="[^[] %% ">'
    expect(html(`${'x ![ %% hi\n'.repeat(count)}x ![ %% ^[\ny ![[^[] %% ](u)]`))
      .toBe(`<p>${'x ![\n'.repeat(count)}x ![\ny ${image}]</p>`)
    expect(html(`${'x ![ %% hidden {%\n'.repeat(count)}end %}`)).toBe(`<p>${'x ![\n'.repeat(count)}end %}</p>`)
  })

  it.each(['x ![ %% hi\n', 'x ![ %% a [b\n', 'x ![ %% hidden {%\n'])('writes a label in the alt text beside many of %j', (line) => {
    const image = 'x ![a \\[^ %% b\\] c](u)\n'
    for (const source of [image + line.repeat(20), line.repeat(20) + image]) {
      const tree = parse(source)
      const written = writeWithDiagnostics(tree)
      expect(written.diagnostics).toEqual([])
      expect(render(parse(written.source))).toBe(render(tree))
    }
  })

  it('ends where a refused opener forms an image once its comment is read', () => {
    expect(html(`x ![ %% ]\nx ](u)\n${'x ![ %% [\n'.repeat(7)}`))
      .toBe(`<p>x <img src="u" alt=" %% ]\nx ">${'\nx !['.repeat(7)}</p>`)
  })

  it('keeps the right images where the reads run out', () => {
    const first = `x ![ok %% ok](u) tail\n${'x ![a %% hi\n'.repeat(60)}${'x ][k %% ]\n'.repeat(60)}`
    expect(html(first)).toMatch(/^<p>x <img src="u" alt="ok %% ok"> tail\n/)
    const label = `${'x ![ %% ]\n'.repeat(60)}x ![ %% {%\nx ![a [^ %% ](u) %}`
    expect(html(label)).toMatch(/x !\[a \[\^<\/p>$/)
    const hidden = `${'x ![ %% ]\n'.repeat(60)}x ![ %% ${'['.repeat(180)}\ny ![a %% b](u)`
    expect(html(hidden)).toMatch(/y <img src="u" alt="a %% b"><\/p>$/)
  })

  it('reads a line of many percent pairs once', () => {
    const source = `x ![${' %%'.repeat(64000)}`
    const state = acquireInlineState()
    scanTokens(state, source, [0, source.length], 0, 2, true)
    // Once with each `%%` as text, and once with the first one as a comment that takes the rest.
    expect(state.charactersRead).toBeLessThanOrEqual(2 * source.length)
    releaseInlineState(state)
  })

  it.each(['^[![\\[^ %% \\][a[b]]](u)]\n', `${'x ![ %% ]\n'.repeat(60)}x ![a \\[^ %% b\\] c](u)\n`])('writes the escapes of a label in the alt text', (source) => {
    const written = writeWithDiagnostics(parse(source))
    expect(written.diagnostics).toEqual([])
    expect(html(written.source)).toBe(html(source))
  })

  it.each(['![`[^ %%]` \\[\\]\\[x\\](\\])](u)\n', '![a [x][k%% b] c](u)\n'])('writes %j as it stands', (source) => {
    expect(writeWithDiagnostics(parse(source))).toMatchObject({ source, diagnostics: [] })
  })

  it('reads a note as without the opener that forms no image', () => {
    const link = '^[<a href="u">^b\n</a></p>'
    expect(html('x a ^[[^b %%\n](u)')).toBe(`<p>x a ${link}`)
    expect(html('x ![a ^[[^b %%\n](u)')).toBe(`<p>x ![a ${link}`)
  })

  it('keeps the image beside an opener at the depth cap', () => {
    const capped = ` ${'['.repeat(200)}![`
    expect(html(`x ![^[ %%[^]]](u)${capped}`)).toBe(`<p>x <img src="u" alt="^[ %%[^]]">${capped}</p>`)
    expect(html(`x ![a ^[[^b %%\n](u)${capped}`)).toBe(`<p>x ![a ^[<a href="u">^b\n</a>${capped}</p>`)
  })
})

// C2-B-197: the block pass takes a line for an image exactly where the inline scan reads one.
describe('a line of one image with percent signs, above a caption', () => {
  const figure = (alt: string): string =>
    `<figure>\n  <img src="u" alt="${alt}">\n  <figcaption>cap</figcaption>\n</figure>`

  it.each(['a [^ %% b] c', '{# [^ %% #}', ':a[b][c[ %% ]]'])('takes the caption for the alt text %j', (alt) => {
    expect(html(`![${alt}](u)\n^ cap`)).toBe(figure(alt))
  })

  it.each([
    ['![:a[b][c[ %% ]](u)', '![<span class="ext-a">b</span>[c['],
    ['![^[^[[^ %%]](u)', '![^[^[[^'],
  ])('leaves %j a paragraph', (line, text) => {
    expect(html(`${line}\n^ cap`)).toBe(`<p>${text}\n^ cap</p>`)
  })
})
