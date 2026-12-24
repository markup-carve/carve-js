import { describe, expect, it } from 'vitest'
import { citations, codeCallouts, details, element, type ExtensionBundle, glossary, imgFence, index, mathBlock, spoiler,
  tableOfContents, tabs, text, tocPlacement } from '../public/extensions.ts'
import { type Block, type BlockExtensionNode, type DocumentNode, type ExtensionRenderer, type Inline, type InlineExtensionNode,
  parse, renderDiff, type RenderOptions, renderWithDiagnostics, renderWithDocumentTransforms } from '../src/index.ts'

const FENCE = '```'

function options(...bundles: ExtensionBundle[]): RenderOptions {
  return { extensions: bundles.flatMap((entry) => entry.extensions),
    renderers: Object.assign({}, ...bundles.map((entry) => entry.renderers)) as ExtensionBundle['renderers'] }
}

function bare(bundle: ExtensionBundle): ExtensionBundle {
  return { extensions: bundle.extensions, renderers: {} }
}

describe('renderDiff keeps the target of each construct in a changed link (carve-js#6797)', () => {
  const source = (text: string): string => `${text}\n\n[^1]: n\n\n[^2]: m\n\n::: glossary\n:: API\n: An.\n:::\n`
  const paragraph = (before: string, after: string): string => {
    const settings = options(glossary())
    const read = (text: string): DocumentNode => parse(source(text), { extensions: settings.extensions ?? [] })
    return renderDiff(read(before), read(after), settings).split('\n')[0] ?? ''
  }
  const note = (n: number): string => `<a id="fnref${n}" href="#fn${n}" role="doc-noteref"><sup>${n}</sup></a>`
  const term = '<a href="#gloss-API" class="term">API</a>'
  const added = '<ins class="carve-diff">n </ins>'

  it('writes the reference to the note and the term to its entry', () => {
    expect(paragraph('[l x[^1] :term[API]](/v)', '[l n x[^1] :term[API]](/v)')).toBe(
      `<p><a href="/v">l ${added}x ${term}</a>${note(1)}</p>`)
  })

  it('does so for several of each', () => {
    expect(paragraph('[l x[^1] :term[API] y[^2] :term[API]](/v)', '[l n x[^1] :term[API] y[^2] :term[API]](/v)')).toBe(
      `<p><a href="/v">l ${added}x ${term} y ${term}</a>${note(1)}${note(2)}</p>`)
  })
})

describe('renderDiff with a renderer that writes its number in another attribute', () => {
  it('pairs the elements in order', () => {
    const extension = { name: 'x.box', version: '1', props: {}, slots: {} }
    const renderer: ExtensionRenderer = { version: '1', render: (_node, host) => {
      const id = host.nextId('box')
      return element('span', [['id', id], ['data-group', id]], [text('k')])
    } }
    const box: InlineExtensionNode = { type: 'inline_extension', name: 'x.box', version: '1', children: [], fallback: [] }
    const document = (before: string): DocumentNode => ({ type: 'document', astVersion: '3.0',
      extensions: [{ name: 'x.box', version: '1', required: false, slots: [] }], children: [
        { type: 'paragraph', children: [{ type: 'text', value: `${before}a` }, structuredClone(box)] },
        { type: 'paragraph', children: [{ type: 'text', value: `${before}b` }, structuredClone(box), structuredClone(box)] }] })
    const html = renderDiff(document(''), document('n '), { extensions: [extension], renderers: { 'x.box': renderer } })
    expect([...html.matchAll(/ id="([^"]*)"/g)].map((match) => match[1])).toEqual(['box-1', 'box-2', 'box-3'])
  })
})

describe('the language of an attribute block (carve-js#6771)', () => {
  const source = (lang: string): string => `{:en}\n:::: tabs\n{:${lang}}\n::: tab "Titre"\ncorps\n:::\n::::\n`

  it('is written on the label and the panel of a tab', () => {
    expect(renderWithDiagnostics(source('fr'), options(tabs())).html).toBe(
      '<div class="tabs" lang="en" role="group" aria-label="Tabs"><input type="radio" name="tabs-1" id="tabs-1-0" checked>' +
      '<label for="tabs-1-0" lang="fr">Titre</label>' +
      '<div class="tab-panel" lang="fr" role="group" aria-label="Titre"><p>corps</p></div></div>')
  })

  it('is written on the button and the panel of an aria tab', () => {
    expect(renderWithDiagnostics(source('fr'), options(tabs({ mode: 'aria' }))).html).toBe(
      '<div class="tabs" lang="en" role="tablist" aria-label="Tabs"><button type="button" role="tab" id="tabs-1-0" ' +
      'aria-selected="true" aria-controls="tabs-1-0-panel" lang="fr">Titre</button><div class="tab-panel" role="tabpanel" ' +
      'id="tabs-1-0-panel" aria-labelledby="tabs-1-0" lang="fr"><p>corps</p></div></div>')
  })

  it('is written on the section of a static tab, an empty one included', () => {
    expect(renderWithDiagnostics(source('fr'), { ...options(tabs()), mode: 'static' }).html)
      .toContain('<section class="tabs-panel" lang="fr"><h3 class="tabs-label">Titre</h3>')
    const document = parse(source('fr'), { extensions: tabs().extensions })
    const tab = (document.children[0] as BlockExtensionNode).slots?.['tabs']?.[0]
    if (tab !== undefined) tab.lang = ''
    expect(renderWithDiagnostics(document, { ...options(tabs()), mode: 'static' }).html).toContain('<section class="tabs-panel" lang="">')
  })

  it('is written on the root of an inline SVG', () => {
    const svg = (body: string): string => `{:fr .c inline}\n${FENCE}img\n${body}\n${FENCE}\n`
    const rendered = (body: string): string => renderWithDiagnostics(svg(body), options(imgFence({ allowInline: true }))).html
    expect(rendered('<svg/>')).toBe('<svg lang="fr" xmlns="http://www.w3.org/2000/svg" class="c"/>')
    // The sanitizer still removes the language of the payload.
    expect(rendered('<svg lang="de"><text lang="de">a</text></svg>'))
      .toBe('<svg lang="fr" xmlns="http://www.w3.org/2000/svg" class="c"><text>a</text></svg>')
  })
})

describe('a transform fallback keeps the attributes of what it copies (carve-js#6762)', () => {
  const placed = (body: string, bundle: ExtensionBundle): { html: string, codes: string[] } => {
    const result = renderWithDiagnostics(`:::: toc\n${body}\n::::\n\n= H\n`, options(bundle, bare(tocPlacement())))
    return { html: result.html, codes: result.diagnostics.map((entry) => entry.code) }
  }
  const rows: Record<string, [string, ExtensionBundle, string]> = {
    'an inline extension': ['q :spoiler[*b*]{#s .c lang=de}', spoiler(),
      '  <p>q <span id="s" class="c" lang="de"><strong>b</strong></span></p>\n'],
    'a captioned fence': [`{#m .c k=v}\n${FENCE}math\nx\n${FENCE}\n^ cap`, mathBlock(), '  <figure id="m" class="c" k="v">\n    <pre>'],
    'a paragraph that becomes empty': ['{#p}\n:index[Z]', index(), '  <p id="p"></p>\n'],
    'a paragraph that keeps a line break': ['{#p}\n:index[Z]\n:index[Y]', index(), '  <p id="p">\n</p>\n'],
    'a block with a class': ['{.c}\n::: details\nd\n:::', details(), '  <div class="c">\n    <p>d</p>\n  </div>\n'],
    'a block with a language': ['{:de}\n::: details\nd\n:::', details(), '  <div lang="de">\n    <p>d</p>\n  </div>\n'],
    'a block with an event handler': ['{onclick=x}\n::: details\nd\n:::', details(), '<div class="toc">\n  <div>\n    <p>d</p>\n  </div>\n'],
  }
  for (const [name, [body, bundle, html]] of Object.entries(rows)) {
    it(`of ${name}`, () => {
      const result = placed(body, bundle)
      expect(result.html).toContain(html)
      expect(result.codes).toEqual(['extension-fallback-rendered'])
    })
  }

  it('reports a reserved attribute and keeps the element for it (C2-X-035)', () => {
    const result = placed('{data-marker=x}\n::: details\nd\n:::', details())
    expect(result.html).toContain('<div class="toc">\n  <div>\n    <p>d</p>\n  </div>\n')
    expect(result.codes).toEqual(['extension-fallback-rendered', 'carrier-attribute-dropped'])
  })

  it('keeps the element of inline content for a reserved attribute and for one that is always dropped (C2-X-035)', () => {
    const reserved = placed('q :spoiler[*b*]{data-marker=x}', spoiler())
    expect(reserved.html).toContain('  <p>q <span><strong>b</strong></span></p>\n')
    expect(reserved.codes).toEqual(['extension-fallback-rendered', 'carrier-attribute-dropped'])
    expect(placed('q :spoiler[*b*]{onclick=x}', spoiler()).html).toContain('  <p>q <span><strong>b</strong></span></p>\n')
  })

  it('reports a reserved key of the element and of its first block, each at its own place (C2-H-116)', () => {
    const result = placed('{data-marker=x}\n::: details\n{DATA-MARKER=y}\nd\n:::', details())
    expect(result.html).toContain('<div class="toc">\n  <div>\n    <p>d</p>\n  </div>\n')
    expect(result.codes).toEqual(['extension-fallback-rendered', 'carrier-attribute-dropped', 'carrier-attribute-dropped'])
  })

  it('leaves an id at the place it was written', () => {
    const html = (input: string, bundle: ExtensionBundle): string => {
      const result = renderWithDiagnostics(input, options(bundle))
      expect(result.diagnostics).toEqual([])
      return result.html
    }
    for (const term of [':foo[abc]{#abc .c}', '[abc]{#abc .c}', '[abc]{#abc}']) {
      const listed = html(`:index[${term}]\n\n::: index\n:::\n`, index())
      expect(listed).toMatch(/<li><span( class="(ext-foo )?c")?>abc<\/span> <a href="#idx-abc-1"/)
      const cited = html(`See [@a; @b].\n\n::: references\n:: a\n:: b\n: ${term}\n:::\n`, citations())
      expect(cited.match(/<span[^>]*>abc<\/span>/g)?.map((tag) => tag.includes('id="abc"'))).toEqual([true, false])
    }
  })

  it('reads the nodes in the metadata of a text', () => {
    const extension: InlineExtensionNode = { type: 'inline_extension', name: 'foo', children: [{ type: 'text', value: 'Z' }] }
    const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'heading', level: 1,
      children: [{ type: 'text', value: 'A', metadata: { title: [extension] } }] }] }
    expect(renderWithDiagnostics(document, options(tableOfContents())).diagnostics).toEqual([])
  })

  it('in a contents list, a glossary and an index', () => {
    const html = (input: string, bundle: ExtensionBundle): string => renderWithDiagnostics(input, options(bare(bundle))).html
    expect(html('= A :foo[Z]{.c k=v}\n', tableOfContents())).toContain('<a href="#A-Z">A <span class="ext-foo c" k="v">Z</span></a>')
    expect(html('::: glossary\n:foo[Z]{.c}\n:::\n', glossary())).toContain('<span class="ext-foo c">Z</span>')
    expect(html('a :index[t]\n\n::: index\n:foo[Z]{.c}\n:::\n', index())).toContain('<span class="ext-foo c">Z</span>')
  })

  it('in a callout list, where a semantic key stays an attribute', () => {
    const input = `${FENCE}\na <1>\n${FENCE}\n<1> :foo[Z]{abbr=q}\n`
    const result = renderWithDiagnostics(input, options(codeCallouts()))
    expect(result.diagnostics).toEqual([])
    expect(result.html).toBe('<pre><code>a <b class="callout" data-callout="1">1</b>\n</code></pre>\n' +
      '<ol class="callouts"><li value="1"><span class="ext-foo" abbr="q">Z</span></li></ol>')
    expect(renderWithDiagnostics(input, options(bare(codeCallouts()))).html).toContain('<span class="ext-foo" ABBR="q">Z</span>')
  })
})

describe('a transform that returns one node at several places (carve-js#6774)', () => {
  const repeated = { name: 'repeat', transform: (view: DocumentNode): DocumentNode =>
    ({ ...view, children: [...view.children.slice(0, 1), ...view.children] }) }
  const ids = (html: string): string[] => [...html.matchAll(/ id="([^"]*)"/g)].map((match) => match[1] ?? '')
  const twice = (input: string, settings: RenderOptions = {}): string => renderWithDocumentTransforms(input, [repeated], settings).html

  it('gives each heading its own id', () => {
    expect(ids(twice('= Heading\n'))).toEqual(['Heading', 'Heading-2'])
  })

  it('gives each note its own number', () => {
    const html = twice('a^[n]\n')
    expect(ids(html)).toEqual(['fnref1', 'fnref2', 'fn1', 'fn2'])
    expect([...html.matchAll(/href="#([^"]*)"/g)].map((match) => match[1])).toEqual(['fn1', 'fn2', 'fnref1', 'fnref2'])
  })

  it('rejects an id that it repeats in the metadata of a text', () => {
    const place = { name: 'place', transform: (view: DocumentNode): DocumentNode => {
      const title: Inline[] = [{ type: 'span', attrs: { id: 'p' }, children: [] }]
      return { ...view, children: [...view.children, { type: 'paragraph', children: [{ type: 'text', value: 'b', metadata: { title } }] }] }
    } }
    expect(renderWithDocumentTransforms('{#p}\na\n', [place]).diagnostics.map((entry) => entry.message))
      .toEqual([expect.stringContaining('duplicate authored id p')])
  })

  it('degrades only the place outside the profile', () => {
    const nest = { name: 'nest', transform: (view: DocumentNode): DocumentNode => {
      const inner = view.children[0]
      if (inner?.type !== 'block_quote') return view
      const quote = (child: Block): Block => ({ type: 'block_quote', children: [child] })
      return { ...view, children: [inner, quote(quote(quote(inner)))] }
    } }
    const html = renderWithDocumentTransforms('> > a\n', [nest], { profile: 'comment' }).html
    expect(html).toContain('<blockquote>\n  <blockquote><p>a</p></blockquote>\n</blockquote>')
    expect(html).toContain('<blockquote><p>&gt; a</p></blockquote>')
  })

  it('reports each written copy of a loss once', () => {
    const extension = { name: 'x.in', version: '1', props: {}, slots: {} }
    const losses = (writes: number): string[] => {
      let call = 0
      const renderer: ExtensionRenderer = { version: '1', render: (node, host) =>
        call++ === writes ? host.inlines(node.children) : text('k') }
      const place = { name: 'place', transform: (view: DocumentNode): DocumentNode => {
        const node: InlineExtensionNode = { type: 'inline_extension', name: 'x.in', version: '1', fallback: [],
          children: [{ type: 'raw_inline', format: 'html', value: '' }] }
        return { ...view, extensions: [{ name: 'x.in', version: '1', required: false, slots: [] }],
          children: [{ type: 'paragraph', children: [node, { type: 'text', value: '-' }, node] }] }
      } }
      return renderWithDocumentTransforms('a\n', [place], { profile: 'article', extensions: [extension], renderers: { 'x.in': renderer } })
        .diagnostics.map((entry) => `${entry.code} ${entry.path}`)
    }
    expect(losses(0)).toEqual(['profile-construct-degraded /children/0/children/0/children/0'])
    expect(losses(1)).toEqual(['profile-construct-degraded /children/0/children/2/children/0'])
  })

  it('keeps the ids of a fallback that shares its content with a slot, at each place', () => {
    const extension = { name: 'x.box', version: '1', props: {}, slots: { body: { kind: 'block' as const } } }
    const box = { name: 'box', transform: (view: DocumentNode): DocumentNode => {
      const body = view.children.filter((block) => block.type === 'heading' || block.type === 'paragraph')
      const node: BlockExtensionNode = { type: 'block_extension', name: 'x.box', version: '1', children: [],
        slots: { body }, fallback: body }
      return { ...view, extensions: [{ name: 'x.box', version: '1', required: false, slots: ['body'] }], children: [node, node] }
    } }
    const renderer: ExtensionRenderer = { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) }
    const html = renderWithDocumentTransforms('= Heading\n\na^[n]\n', [box],
      { extensions: [extension], renderers: { 'x.box': renderer } }).html
    expect(ids(html)).toEqual(['Heading', 'fnref1', 'Heading-2', 'fnref2', 'fn1', 'fn2'])
  })

  it('keeps an authored snippet definition out of the refused ones', () => {
    const last = { name: 'last', transform: (view: DocumentNode): DocumentNode =>
      ({ ...view, children: [...view.children, ...view.children.slice(-1)] }) }
    const result = renderWithDocumentTransforms('{$s}: b\n\nSee {{ $s }}.\n', [last])
    expect(result.diagnostics).toEqual([])
    expect(result.html).toBe('<p>See b.</p>\n<p>See b.</p>')
  })
})
