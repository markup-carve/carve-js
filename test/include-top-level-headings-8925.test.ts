// carve#8925: the headings of an included file in carve.headingNumbers, carve.toc and carve.tocPlacement
// (C2-X-077: the ones a section wraps; C2-N-075: an expanded include is read as its children).
import { describe, expect, it } from 'vitest'
import { headingNumbers, type ExtensionBundle, tableOfContents, tocPlacement } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../public/index.ts'
import { virtualResolver } from './support/includes.ts'

const FILES = {
  part: '== Part\n\n> == Quoted\n\n:::\n== In a div\n:::\n\n{{ deep }}\n',
  deep: '=== Deep\n',
}
const SOURCE = '::: toc\n:::\n\n= Top\n\n{{ part }}\n\n== Last\n\nSee </#Deep> and </#Last>.\n'
const IN_PLACE = SOURCE.replace('{{ part }}\n', FILES.part).replace('{{ deep }}\n', FILES.deep)

function html(source: string, bundle: ExtensionBundle, options: object = {}, files: Record<string, string> = FILES): string {
  const result = renderWithDiagnostics(source, { ...bundle, includes: { resolver: virtualResolver(files) }, ...options })
  expect(result.diagnostics.filter(({ code }) => code === 'extension-transform-failed')).toEqual([])
  return result.html
}

const numbers = (text: string): string[] =>
  [...text.matchAll(/section-number">([\d.]+)<\/span> ([^<]*)</gu)].map(([, at, title]) => `${at} ${title}`)
const entries = (text: string): string[] => [...text.slice(0, text.indexOf('</nav>')).matchAll(/href="#([^"]*)"/gu)].map(([, id]) => id!)

describe('headings of an included file', () => {
  it.each([true, false])('stand as with the text in place, sections %s', (sections) => {
    for (const bundle of [headingNumbers(), headingNumbers({ minLevel: 2 }), tableOfContents(), tableOfContents({ maxLevel: 2 }),
      tocPlacement()]) {
      expect(html(SOURCE, bundle, { sections })).toBe(html(IN_PLACE, bundle, { sections }))
    }
  })

  it('take a number and an entry at the top level only', () => {
    const numbered = html(SOURCE, headingNumbers())
    expect(numbers(numbered)).toEqual(['1 Top', '1.1 Part', '1.1.1 Deep', '1.2 Last'])
    expect(numbered).toContain('See <a href="#Deep">Section 1.1.1 - Deep</a> and <a href="#Last">Section 1.2 - Last</a>.')
    expect(entries(html(SOURCE, tableOfContents()))).toEqual(['Top', 'Part', 'Deep', 'Last'])
    expect(entries(html(SOURCE, tocPlacement()))).toEqual(['Top', 'Part', 'Deep', 'Last'])
  })

  it('take none where the include stands in a container', () => {
    const source = '::: toc\n:::\n\n= Top\n\n> {{ deep }}\n\n- {{ deep }}\n\nx[^n]\n\n[^n]: {{ deep }}\n'
    expect(numbers(html(source, headingNumbers()))).toEqual(['1 Top'])
    expect(entries(html(source, tableOfContents()))).toEqual(['Top'])
    expect(entries(html(source, tocPlacement()))).toEqual(['Top'])
  })

  it('count the levels after a shift, and each reach of a file', () => {
    const source = '::: toc\n:::\n\n= Top\n\n{{ deep @shift:-1 }}\n\n{{ deep }}\n'
    expect(numbers(html(source, headingNumbers()))).toEqual(['1 Top', '1.1 Deep', '1.1.1 Deep'])
    expect(entries(html(source, tableOfContents()))).toEqual(['Top', 'Deep', 'Deep-2'])
    expect(entries(html(source, tocPlacement()))).toEqual(['Top', 'Deep', 'Deep-2'])
  })

  it('leave out an unexpanded include, and a heading that takes no number', () => {
    const files = { part: '{.unnumbered}\n== Part\n\n{{ gone }}\n\n=== Sub\n' }
    expect(numbers(html('= Top\n\n{{ part }}\n', headingNumbers(), {}, files))).toEqual(['1 Top', '1.1 Sub'])
  })

  it('place a table that the included file asks for', () => {
    expect(entries(html('= Top\n\n{{ part }}\n', tocPlacement(), {}, { part: '::: toc\n:::\n\n== Part\n' })))
      .toEqual(['Top', 'Part'])
  })
})
