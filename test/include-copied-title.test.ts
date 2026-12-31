// A heading title that an extension copies out of its file keeps the scope of that file (C2-N-054, C2-N-055, C2-N-092),
// and a finding on the copy names the file its range counts in (C2-N-063, C2-A-142).
import { describe, expect, it } from 'vitest'
import { type ExtensionBundle, headingNumbers, headingPermalinks, tableOfContents, tocPlacement } from '../public/extensions.ts'
import { type Diagnostic, type DocumentNode, parse, renderDiff, type RenderOptions, renderWithDiagnostics,
  renderWithDocumentTransforms } from '../public/index.ts'
import { virtualResolver } from './support/includes.ts'

type Files = Record<string, string>

const PART = { 'part.crv': '= Hi ![A][r]\n\n[r]: /local\n' }
const INCLUDE = '{{ part.crv }}\n'
const PLACED = '::: toc\n:::\n\n'
const REFERRED = 'See </#Hi-A>.\n\n'

function render(source: string, files: Files, options: RenderOptions = {}): { html: string, diagnostics: Diagnostic[] } {
  const result = renderWithDiagnostics(source, { ...options, includes: { resolver: virtualResolver(files) } })
  expect(result.diagnostics.filter(({ code }) => code === 'extension-transform-failed')).toEqual([])
  return result
}

/** The bundle without its renderers, so its fallback is written. */
function bare({ extensions }: ExtensionBundle): RenderOptions {
  return { extensions }
}

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) return
  Object.values(value).forEach(freeze)
  Object.freeze(value)
}

const images = (html: string): string[] => [...html.matchAll(/<img src="([^"]*)"/gu)].map(([, src]) => src!)
const COPIES: [string, string, RenderOptions][] = [
  ['toc', '', tableOfContents()],
  ['toc at the bottom', '', tableOfContents({ position: 'bottom' })],
  ['toc without its renderer', '', bare(tableOfContents())],
  ['tocPlacement', PLACED, tocPlacement()],
  ['tocPlacement without its renderer', PLACED, bare(tocPlacement())],
  ['headingNumbers', REFERRED, headingNumbers()],
  ['headingNumbers with titles', REFERRED, headingNumbers({ crossref: 'title' })],
  ['headingPermalinks', REFERRED, headingPermalinks()],
]

it('a title copied into the body of a placed table of contents resolves in the file of its heading', () => {
  const source = '[r]: /outer\n\n::: toc\nSee </#Hi-A>.\n:::\n\n{{ part.crv }}\n'
  const options = { extensions: [...headingNumbers().extensions, ...tocPlacement().extensions] }
  expect(images(render(source, PART, options).html)).toEqual(['/local', '/local', '/local'])
})

describe.each(COPIES)('a title copied by %s', (_, lead, options) => {
  it.each(['[r]: /outer\n\n', ''])('resolves a reference in the file of the heading, after %j', (outer) => {
    expect(images(render(outer + lead + INCLUDE, PART, options).html)).toEqual(['/local', '/local'])
  })

  it('holds at every depth, and falls back to the files further out', () => {
    const files = { mid: '{{ deep }}\n\n[r]: /mid\n[s]: /mid-s\n', deep: '= Hi ![A][r]![A][s]![A][t]\n\n[r]: /deep\n' }
    const html = render(`[r]: /outer\n[s]: /outer\n[t]: /top\n\n${lead.replace('Hi-A', 'Hi-AAA')}{{ mid }}\n`, files, options).html
    expect(images(html)).toEqual(['/deep', '/mid-s', '/top', '/deep', '/mid-s', '/top'])
  })

  it('holds for a tree and for its frozen copy', () => {
    const tree = parse(`[r]: /outer\n\n${lead}${INCLUDE}`, { includes: { resolver: virtualResolver(PART) } })
    expect(images(renderWithDiagnostics(tree, options).html)).toEqual(['/local', '/local'])
    freeze(tree)
    expect(images(renderWithDiagnostics(tree, options).html)).toEqual(['/local', '/local'])
  })

  it('survives a later transform that builds a new root', () => {
    const rebuild = { name: 'x.rebuild', transform: (view: DocumentNode): DocumentNode => ({ ...view, children: [...view.children, {
      type: 'paragraph', children: [{ type: 'text', value: 'end' }] }] }) }
    const append = { name: 'x.append', transform: (view: DocumentNode): DocumentNode => {
      view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'more' }] })
      return view
    } }
    const { html } = renderWithDocumentTransforms(`[r]: /outer\n\n${lead}${INCLUDE}`, [rebuild, append],
      { ...options, includes: { resolver: virtualResolver(PART) } })
    expect(html).toContain('more')
    expect(images(html)).toEqual(['/local', '/local'])
  })

  it('names the file of a denied destination in a tree and in its frozen copy', () => {
    const tree = parse(`${lead}{{ p }}\n`, { includes: { resolver: virtualResolver({ p: 'ü\n\n= Hi ![A](file:pic)\n' }) } })
    for (const each of [() => undefined, freeze]) {
      each(tree)
      const found = denied(renderWithDiagnostics(tree, { ...options, urlPolicy: { allow: ['https'] } }))
      expect(found).toHaveLength(2)
      const [first, second] = found.map(({ file, range, includedBy }) => ({ file, range, includedBy }))
      expect(first).toEqual(second)
      expect(first).toMatchObject({ file: 'p' })
    }
  })

  it('names the file of a denied destination', () => {
    const files = { p: 'ü\n\n= Hi ![A](file:pic)\n' }
    const policy = { ...options, urlPolicy: { allow: ['https'] } }
    const found = denied(render(`${lead}{{ p }}\n`, files, policy))
    const alone = denied(render(lead + files.p, {}, policy))
    expect(found.length).toBe(alone.length)
    expect(found.length).toBe(2)
    const at = Buffer.byteLength(lead)
    for (const entry of found) expect(entry).toMatchObject({ file: 'p', includedBy: [{ range: { startOffset: at, endOffset: at + 7 } }] })
    expect(found.map((entry) => covered(entry, '', files))).toEqual(['file:pic', 'file:pic'])
  })
})

const denied = ({ diagnostics }: { diagnostics: Diagnostic[] }): Diagnostic[] =>
  diagnostics.filter(({ code }) => code === 'destination-denied')

/** The text that `range` covers in the file the entry names. */
function covered({ file, range }: Diagnostic, source: string, files: Files): string {
  return Buffer.from(file === undefined ? source : files[file]!).subarray(range!.startOffset, range!.endOffset).toString()
}

const entries = (html: string): string => html.slice(0, html.indexOf('</nav>'))

describe('a copied title', () => {
  const twice = { p: '= One ![A][x]\n\n[x]: /ok\n\n%% #region b\n= Two ![B][x]\n\n[x]: javascript:second\n%% #endregion b\n' }

  it('keeps two selections of one file apart', () => {
    const files = { p: '= One ![A][x]\n\n= Two ![A][y]\n\n[x]: /x\n\n[y]: /y\n' }
    const { html } = render('[x]: /no\n\n[y]: /no\n\n{{ p @lines:1-1 }}\n\n{{ p @lines:3-3 }}\n', files, tableOfContents())
    expect(images(html)).toEqual(['/x', '/y', '/x', '/y'])
  })

  it('reports the definition that its selection used', () => {
    const source = '{{ p @lines:1-3 }}\n\n{{ p @lines:6-8 }}\n'
    const result = render(source, twice, tableOfContents())
    expect(images(result.html)).toEqual(['/ok', '', '/ok', ''])
    const found = denied(result)
    expect(found.map((entry) => [entry.file, entry.includedBy, covered(entry, source, twice)])).toEqual(
      [0, 1].map(() => ['p', [{ range: { startOffset: 20, endOffset: 38 } }], 'javascript:second']))
  })

  it('takes the abbreviations of its file', () => {
    const files = { p: '= The HTML page\n\n*[HTML]: Inner\n' }
    const { html } = render('HTML\n\n*[HTML]: Outer\n\n{{ p }}\n', files, tableOfContents())
    expect([...html.matchAll(/<abbr title="([^"]*)"/gu)].map(([, title]) => title)).toEqual(['Inner', 'Outer', 'Inner'])
  })

  it('leaves out the footnotes of its file', () => {
    const files = { p: '= Hi[^n] ![A][r]\n\n[^n]: Inner\n\n[r]: /local\n' }
    const { html } = render('Top[^n]\n\n[^n]: Outer\n\n{{ p }}\n', files, tableOfContents())
    expect(entries(html)).toContain('<a href="#Hi-A">Hi <img src="/local" alt="A"></a>')
    expect(html.match(/<li id="fn\d+"/gu)).toHaveLength(2)
  })

  it('resolves a snippet in the file that defines it', () => {
    const files = { p: '{$own}: ![A][r]\n\n{{ q }}\n\n= Hi {{ $own }} *b {{ $deep }}* ![A][r]\n\n[r]: /p\n', q: '{$deep}: ![A][r]\n\n[r]: /q\n' }
    const { html } = render('[r]: /outer\n\n{{ p }}\n', files, tableOfContents())
    const heading = images(html.slice(html.indexOf('<h1>')))
    expect(images(entries(html))).toEqual(heading)
    expect(heading).toHaveLength(3)
    expect(heading).not.toContain('/outer')
  })

  it('keeps the scope of an inline extension that its fallback writes as core nodes', () => {
    const files = { p: '= :x[![A][r]]\n\n[r]: /local\n' }
    for (const options of [tableOfContents(), bare(tableOfContents())]) {
      expect(images(render('[r]: /outer\n\n{{ p }}\n', files, options).html)).toEqual(['/local', '/local'])
    }
  })

  it('writes no second roundtrip carrier for a snippet', () => {
    const files = { p: '{$s}: *b*\n\n= Hi {{ $s }}\n' }
    const alone = render(files.p, {}, { ...tableOfContents(), roundtrip: true }).html
    const { html } = render('{{ p }}\n', files, { ...tableOfContents(), roundtrip: true })
    expect(entries(html)).toBe(entries(alone))
  })

  it('reads the title of the including document in that document, also where an included file holds the copy', () => {
    const source = '[r]: /outer\n\n= Hi ![A][r]\n\n{{ p }}\n'
    expect(images(render(source, { p: `${REFERRED}[r]: /local\n` }, headingNumbers()).html)).toEqual(['/outer', '/outer'])
    expect(images(render(source, { p: `${PLACED}[r]: /local\n` }, tocPlacement()).html)).toEqual(['/outer', '/outer'])
    expect(images(render(source, { p: '[r]: /local\n' }, tableOfContents()).html)).toEqual(['/outer', '/outer'])
  })

  it('names the top-level document or another file for a copy that stands in an included file', () => {
    const files = { p: `ü ${REFERRED}`, q: '= Hi ![A](file:qq)\n' }
    const policy = { ...headingNumbers(), urlPolicy: { allow: ['https'] } }
    const top = 'ü\n\n= Hi ![A](file:top)\n\n{{ p }}\n'
    const own = denied(render(top, files, policy))
    expect(own.map((entry) => [entry.file, entry.includedBy, covered(entry, top, files)]))
      .toEqual([[undefined, undefined, 'file:top'], [undefined, undefined, 'file:top']])
    const both = denied(render('{{ p }}\n\n{{ q }}\n', files, policy))
    expect(both.map((entry) => [entry.file, entry.includedBy, covered(entry, '', files)])).toEqual(
      [0, 1].map(() => ['q', [{ range: { startOffset: 9, endOffset: 16 } }], 'file:qq']))
  })

  it('names the chain of includes around its heading', () => {
    const files = { mid: '{{ deep }}\n', deep: '= Hi ![A](file:x)\n' }
    const found = denied(render('{{ mid }}\n', files, { ...tableOfContents(), urlPolicy: { allow: ['https'] } }))
    expect(found).toHaveLength(2)
    expect(found[0]).toMatchObject({ file: 'deep',
      includedBy: [{ range: { startOffset: 0, endOffset: 9 } }, { file: 'mid', range: { startOffset: 0, endOffset: 10 } }] })
    expect(found[0]!.includedBy).toEqual(found[1]!.includedBy)
  })

  it('names the inclusion of its heading where one file is included twice', () => {
    const files = { p: 'See </#Hi-A>.\n\n= Hi ![A](file:x)\n' }
    const found = denied(render('{{ p @lines:1-1 }}\n\n{{ p @lines:3-3 }}\n', files,
      { ...headingNumbers(), urlPolicy: { allow: ['https'] } }))
    expect(found.map(({ file, includedBy }) => [file, includedBy])).toEqual(
      [0, 1].map(() => ['p', [{ range: { startOffset: 20, endOffset: 38 } }]]))
  })

  it('keeps the chain of includes where a later transform rebuilds the include', () => {
    const { extensions } = headingNumbers()
    const files = { p: 'See </#Hi-A>.\n\n= Hi ![A](file:x)\n' }
    const rebuild = { name: 'x.rebuild', transform: (view: DocumentNode): DocumentNode => ({ ...view,
      children: view.children.map((node) => node.type === 'include' ? { ...node } : node) }) }
    const { diagnostics } = renderWithDocumentTransforms(parse('{{ p }}\n', { includes: { resolver: virtualResolver(files) } }),
      [rebuild], { extensions, urlPolicy: { allow: ['https'] } })
    const found = denied({ diagnostics })
    expect(found.map(({ includedBy }) => includedBy)).toEqual([0, 1].map(() => [{ range: { startOffset: 0, endOffset: 7 } }]))
  })

  it('calls the resolver once for each include', () => {
    const resolver = virtualResolver(PART)
    let calls = 0
    renderWithDiagnostics(INCLUDE, { ...tableOfContents(), includes: { resolver: (request) => { calls++; return resolver(request) } } })
    expect(calls).toBe(1)
  })

  it('holds in a rendered diff', () => {
    const options = { includes: { resolver: virtualResolver(PART) } }
    const tree = parse(`[r]: /outer\n\n${INCLUDE}`, options)
    const html = renderDiff(tree, tree, { ...tableOfContents() })
    expect(images(html)).toEqual(['/local', '/local'])
  })
})
