import { describe, expect, it } from 'vitest'
import { citations, codeCallouts, type ExtensionBundle, externalLinks, glossary, headingNumbers, headingPermalinks, index,
  inlineFootnotesToParentheses, tableOfContents, tabNormalize, tocPlacement } from '../public/extensions.ts'
import { renderWithDocumentTransforms } from '../src/index.ts'

function definitions(count: number, width: number, inner: string): string {
  return Array.from({ length: count }, (_, i) =>
    `{$s${i}}: ${'['.repeat(width)}${i === count - 1 ? inner : `{{ $s${i + 1} }}`}${']{.x}'.repeat(width)}`).join('\n') + '\n\n'
}

const GLOSSARY = '\n\n::: glossary\n:: API\n: An interface.\n:::\n'

/** The HTML without the spans of the copies; no transform may fail. */
function rendered(input: string, ...bundles: ExtensionBundle[]): string {
  const result = renderWithDocumentTransforms(input, [], { extensions: bundles.flatMap((entry) => entry.extensions),
    renderers: Object.assign({}, ...bundles.map((entry) => entry.renderers)) as ExtensionBundle['renderers'] })
  expect(result.diagnostics).toEqual([])
  return result.html.replaceAll('<span class="x">', '').replaceAll('</span>', '')
}

describe('C2-N-093: a document transform reads every view the snippet limits allow (carve#8587)', () => {
  it('links the term of the ticket and places its glossary', () => {
    expect(rendered(definitions(2, 150, ':term[API]') + 'See {{ $s0 }}.' + GLOSSARY, glossary())).toBe(
      '<p>See <a href="#gloss-API" class="term">API</a>.</p>\n<div class="glossary">\n  <dl class="glossary">\n' +
      '    <dt id="gloss-API">API</dt>\n    <dd>An interface.</dd>\n  </dl>\n</div>')
  })

  const deep = (inner: string): string => definitions(16, 199, inner)

  it('reads 16 definitions at the inline limit in the apparatus transforms', () => {
    expect(rendered(deep(':term[API]') + 'See {{ $s0 }}.' + GLOSSARY, glossary())).toContain('<a href="#gloss-API" class="term">API</a>')
    expect(rendered(deep('x') + 'See :term[API].\n\n::: glossary\n:: API\n: An {{ $s0 }}.\n:::\n', glossary())).toContain('<dd>An x.</dd>')
    expect(rendered(deep('API') + ':index[{{ $s0 }}]\n\n::: index\n:::\n', index())).toContain('<li>API <a href="#idx-api-1"')
    expect(rendered(deep('API') + ':cite[a]\n\n::: references\n:: a\n: An {{ $s0 }}.\n:::\n', citations()))
      .toContain('<li id="ref-a">An API.</li>')
  })

  it('reads them in the navigation transforms, several in a row', () => {
    const heading = deep('API') + '= See {{ $s0 }}\n\n'
    expect(rendered(heading + '</#See-API>\n', tableOfContents(), headingNumbers(), headingPermalinks(), externalLinks()))
      .toContain('<li><a href="#See-API">See API</a></li>')
    expect(rendered(heading + '::: toc\n:::\n', tocPlacement())).toContain('<li><a href="#See-API">See API</a></li>')
    // Two placements count the bytes of the heading and the title.
    expect(rendered(heading + '::: toc "T {{ $s0 }}"\n:::\n\n::: toc\n:::\n', tocPlacement())).toContain('T API')
  })

  it('reads them in the remaining transforms', () => {
    expect(rendered(deep('a`b\tc`^[note]') + '{{ $s0 }}\n', tabNormalize(), inlineFootnotesToParentheses()))
      .toBe('<p>a<code>b  c</code> (note)</p>')
    expect(rendered(deep('API') + '```\nx <1>\n```\n<1> see {{ $s0 }}\n', codeCallouts())).toContain('see API')
  })

  it('still refuses a transform whose output nests deeper than the limits', () => {
    const nest = (levels: number) => ({ name: 'nest', transform: (view: Parameters<NonNullable<
      ExtensionBundle['extensions'][number]['documentTransform']>['transform']>[0]) => {
      const last = view.children.at(-1)
      if (last?.type === 'paragraph') {
        for (let i = 0; i < levels; i++) last.children = [{ type: 'span', children: last.children }]
      }
      return view
    } })
    const codes = (input: string, levels: number): string[] =>
      renderWithDocumentTransforms(input, [nest(levels)]).diagnostics.map((entry) => entry.code)
    expect(codes('a\n', 200)).toEqual([])
    expect(codes('a\n', 201)).toEqual(['extension-transform-failed'])
    expect(codes('{$s}: b\n\n{{ $s }}\n', 3400)).toEqual([])
    expect(codes('{$s}: b\n\n{{ $s }}\n', 3401)).toEqual(['extension-transform-failed'])
  })
})
