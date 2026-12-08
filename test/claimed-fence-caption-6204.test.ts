import { describe, expect, it } from 'vitest'
import { element, format, parse, render, renderWithDiagnostics, renderWithDocumentTransforms, write } from '../public/index.ts'
import { codeCallouts, codeGroup, imgFence, mathBlock, mermaid, presets, withExtensions } from '../public/extensions.ts'

const F = '```'
const standard = withExtensions(presets(), mathBlock())
const MERMAID = `{#f .w}\n${F}mermaid\nA --> B\n${F}\n^ Figure #: A *diagram*\n`

function html(source: string, bundle = standard, options = {}): string {
  return render(source, { extensions: bundle.extensions, renderers: bundle.renderers, ...options })
}

/** The render with the element of each fence replaced, which is where a claimed fence and a core one differ. */
function outline(source: string): string {
  return source.replace(/<pre[^>]*>[\s\S]*?<\/pre>|<div class="(?:chart|math display)[^>]*>[\s\S]*?<\/div>/g, '@')
}

describe('the caption of a claimed fence (carve-js#6204)', () => {
  it('writes the figure of the core around the output of the renderer', () => {
    expect(html(`${MERMAID}\nSee </#f>.\n`)).toBe(`<figure id="f" class="w">
  <pre class="mermaid" role="img" aria-label="mermaid">A --> B</pre>
  <figcaption>Figure 1: A <strong>diagram</strong></figcaption>
</figure>
<p>See <a href="#f">Figure 1</a>.</p>`)
  })

  it('adds no second figure for wrapInFigure', () => {
    const bundle = mermaid({ wrapInFigure: true })
    expect(html(MERMAID, bundle)).not.toContain('mermaid-figure')
    expect(html(`${F}mermaid\nx\n${F}\n`, bundle)).toContain('<figure class="mermaid-figure">')
  })

  it('makes a claimed fence a panel of its figure group', () => {
    expect(html(`::: figure\n{#p}\n${F}math\ny\n${F}\n^ one\n:::\n^ Figure #: all\n\n</#p>\n`)).toBe(`<figure class="carve-figure-group">
  <figure id="p" class="carve-figure-panel">
    <div class="math display" role="math">\\[y\\]</div>
    <figcaption>one</figcaption>
  </figure>
  <figcaption>Figure 1: all</figcaption>
</figure>
<p><a href="#p">Figure 1a</a></p>`)
  })

  it('keeps the alt text of an img fence on its image', () => {
    const source = `{#i alt="Alt"}\n${F}img\n<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>\n${F}\n^ cap\n`
    const out = html(source, imgFence())
    expect(out).toMatch(/^<figure id="i">\n {2}<img src="[^"]+" alt="Alt">\n {2}<figcaption>cap<\/figcaption>\n<\/figure>$/)
  })

  it('writes the core figure where the renderer fails or the mode has none', () => {
    expect(html(MERMAID, standard, { mode: 'static' })).toBe(render(MERMAID, { mode: 'static' }))
    const bad = MERMAID.replace('mermaid', 'img')
    expect(html(bad, imgFence())).toBe(render(bad))
  })

  it('reports a failed or missing renderer at the fence', () => {
    const name = 'carve.fencedRender.mermaid'
    const failing = { [name]: { version: '1', render: () => { throw new Error('boom') } } }
    for (const renderers of [failing, {}]) {
      const { diagnostics } = renderWithDiagnostics(MERMAID, { extensions: standard.extensions, renderers })
      expect(diagnostics.map((entry) => entry.path)).toEqual(['/children/0'])
    }
  })

  it('keeps the caption of a claimed fence with a slot of its own', () => {
    const out = render(`${F}demo\nx\n${F}\n^ Figure #: cap\n`, {
      extensions: [{ name: 'acme.demo', version: '1', matcher: { form: 'fence', name: 'demo' }, props: {},
        slots: { note: { kind: 'inline' } }, transform: (claim) => claim.form !== 'fence' ? null : {
          type: 'block_extension', name: 'acme.demo', version: '1', children: [], fallback: [claim.node],
          slots: { note: [{ type: 'text', value: 'n' }] } } }],
      renderers: { 'acme.demo': { version: '1', render: (node, host) => element('b', [], [host.inlines(node.slots?.['note'] ?? [])]) } },
    })
    expect(out).toBe('<figure>\n  <b>n</b>\n  <figcaption>Figure 1: cap</figcaption>\n</figure>')
  })

  it('keeps the caption of a code block with callouts', () => {
    const bundle = codeCallouts()
    const out = renderWithDocumentTransforms(`{#c .line-numbers}\n${F}php\nfoo(); <1>\n${F}\n^ Listing #: code\n`, bundle.transforms ?? [],
      { extensions: bundle.extensions, renderers: bundle.renderers })
    expect(out.html).toBe(`<figure id="c">
  <pre class="line-numbers"><code class="language-php">foo(); <b class="callout" data-callout="1">1</b>
</code></pre>
  <figcaption>Listing 1: code</figcaption>
</figure>`)
  })

  it('keeps the caption of a highlighted code group panel', () => {
    const out = html(`::: code-group\n${F}js\nx\n${F}\n^ *one*\n:::\n`, codeGroup({ highlighter: (code) => `<pre>${code}</pre>` }))
    expect(out).toContain('<figure><pre>x</pre><figcaption><strong>one</strong></figcaption></figure>')
  })

  it('keeps the text of a claimed fence in a quote that the profile degrades', () => {
    expect(html(`> ${F}mermaid\n> x\n> ${F}\n> ^ cap\n`, standard, { profile: 'minimal' })).toBe('<p>&gt; x cap</p>')
  })

  const fences = [`${F}mermaid\nx\n${F}\n`, `{#i .w data-x=1}\n${F}mermaid "T" [L]\nx\n\ny\n${F}\n`, `${F}math\ny\n${F}\n`, `${F}chart\n${F}\n`]
  const captions = ['^ cap\n', '^ Figure #: *a* `b` [x](y)\n', '%% note\n^ cap\n', '^ a\n  wrapped *line*\n', '^ a[^n]\n', '^ \\# 1 ^ x\n']
  const indent = (source: string, mark: string): string =>
    source.trimEnd().split('\n').map((line) => `${mark}${line}`.trimEnd()).join('\n') + '\n'
  const places: Record<string, (source: string) => string> = {
    document: (source) => source,
    quote: (source) => indent(source, '> '),
    list: (source) => `- a\n\n${indent(source, '  ')}`,
    div: (source) => `::: note\n${source}:::\n`,
    group: (source) => `::: figure\n${source}\n${source.replace('#i', '#j')}:::\n^ all\n`,
    'before a comment': (source) => `${source}%% late\n\nafter\n`,
  }
  it.each(Object.entries(places))('renders and writes it like a core code block in a %s', (_name, place) => {
    for (const fence of fences) {
      for (const caption of captions) {
        const source = `${place(fence + caption)}\n[^n]: note\n`
        const { extensions } = standard
        expect(outline(html(source))).toBe(outline(render(source)))
        expect(outline(html(source, standard, { sourceLines: true }))).toBe(outline(render(source, { sourceLines: true })))
        expect(write(parse(source, { extensions }))).toBe(write(parse(source)))
        expect(write(parse(source, { extensions }), { extensions })).toBe(write(parse(source)))
        expect(format(source, { extensions })).toBe(format(source))
      }
    }
  })
})
