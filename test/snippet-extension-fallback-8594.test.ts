import { describe, expect, it } from 'vitest'
import { citations, type ExtensionBundle, glossary, index, mermaid, tabs } from '../public/extensions.ts'
import { forEachSlot } from '../src/ast.ts'
import { type DocumentNode, type Inline, type Node, parse, type RenderOptions, renderView, renderWithDiagnostics,
  } from '../src/index.ts'

const GLOSSARY = '\n\n::: glossary\n:: API\n: An.\n:::\n'
const PLACED = '\n<div class="glossary">\n  <dl class="glossary">\n    <dt id="gloss-API">API</dt>\n    <dd>An.</dd>\n  </dl>\n</div>'
const LINK = '<a href="#gloss-API" class="term">API</a>'

function options(...bundles: ExtensionBundle[]): RenderOptions {
  return { extensions: bundles.flatMap((entry) => entry.extensions),
    renderers: Object.assign({}, ...bundles.map((entry) => entry.renderers)) as ExtensionBundle['renderers'] }
}

/** The HTML of `input`, which may report nothing. */
function html(input: string, settings = options(glossary())): string {
  const result = renderWithDiagnostics(input, settings)
  expect(result.diagnostics, input).toEqual([])
  return result.html
}

/** The first extension node of the paragraph behind the definitions, in the render view. */
function claimed(input: string): Extract<Node, { type: 'inline_extension' }> {
  const view = renderView(input, options(glossary()))
  const paragraph = view.children.find((node) => node.type === 'paragraph')
  const found = paragraph?.children.find((node) => node.type === 'inline_extension')
  if (found?.type !== 'inline_extension') throw new Error('no extension node')
  return found
}

function extensionsInFallbacks(view: DocumentNode): number {
  let count = 0
  const walk = (node: Node, inside: boolean): void => {
    if (inside && (node.type === 'inline_extension' || node.type === 'block_extension')) count++
    forEachSlot(node, (nodes, step) => { for (const child of nodes) walk(child, inside || step === 'fallback') })
  }
  walk(view, false)
  return count
}

describe('C2-X-022: a snippet copy in a fallback is core content (carve#8594)', () => {
  it('links the term of the ticket and places its glossary', () => {
    expect(html('{$s}: :term[API]\n\nSee :term[{{ $s }}].' + GLOSSARY))
      .toBe(`<p>See <span class="term">${LINK}</span>.</p>${PLACED}`)
  })

  it('takes a core extension in the snippet', () => {
    expect(html('{$s}: :b[API]\n\nSee :term[{{ $s }}].' + GLOSSARY))
      .toBe(`<p>See <a href="#gloss-API" class="term"><span class="ext-b">API</span></a>.</p>${PLACED}`)
  })

  it('renders four definitions of 31 nested terms', () => {
    const definitions = Array.from({ length: 4 }, (_, i) =>
      `{$s${i}}: ${':term['.repeat(31)}${i === 3 ? 'API' : `{{ $s${i + 1} }}`}${']'.repeat(31)}\n`).join('')
    expect(html(`${definitions}\nSee :term[{{ $s0 }}].${GLOSSARY}`))
      .toBe(`<p>See ${'<span class="term">'.repeat(124)}${LINK}${'</span>'.repeat(124)}.</p>${PLACED}`)
  })

  it('keeps the extension in the slot and gives the fallback the span of the source form', () => {
    const node = claimed('{$s}: a :term[*b*]{#i .k n=v :de}\n\n:term[{{ $s }}]\n')
    expect(node.slots?.['text']).toMatchObject([{ type: 'text', value: 'a ' }, { type: 'inline_extension', name: 'carve.term' }])
    expect(node.fallback).toMatchObject([{ type: 'text', value: 'a ' },
      { type: 'span', attrs: { classes: ['ext-term', 'k'], keyValues: [['n', 'v']] }, lang: 'de',
        children: [{ type: 'strong', children: [{ type: 'text', value: 'b' }] }] }])
    expect(JSON.stringify(node.fallback)).not.toContain('"id"')
  })

  it('writes a copy in the caption of a claimed fence as the same text written there', () => {
    const fence = '```mermaid\ngraph\n```\n^ Cap '
    for (const inline of [':term[API]', ':term[API]{.k}', ':term[API]{:de}', ':b[API]', '*:term[:b[API]]*']) {
      expect(html(`{$s}: ${inline}\n\n${fence}{{ $s }}\n`, options(glossary(), mermaid())), inline)
        .toBe(html(`${fence}${inline}\n`, options(glossary(), mermaid())))
    }
  })

  it('gives a tab title and the fallback that shares its list their own copies', () => {
    const input = '{$s}: :term[API]\n\n:::: tabs\n::: tab "A {{ $s }}"\nx {{ $s }}\n:::\n::::' + GLOSSARY
    const output = html(input, options(glossary(), tabs()))
    expect(output).toContain(`>A ${LINK}</label>`)
    expect(output).toContain(`<p>x ${LINK}</p>`)
    expect(output).toContain(PLACED)
  })

  it('reports a use without a definition in a tab title as often as before', () => {
    const codes = (definition: string): string[] => renderWithDiagnostics(
      `${definition}:::: tabs\n::: tab "A {{ $nope }}"\nx\n:::\n::::\n`, options(glossary(), tabs())).diagnostics.map((entry) => entry.code)
    expect(codes('{$s}: :term[API]\n\n')).toEqual(codes(''))
  })

  it('lowers the extensions of a supplied tree with their attributes, language and direction', () => {
    const text: Inline = { type: 'text', value: 'x' }
    const block = { type: 'block_extension', name: 'demo.box', version: '1', children: [], attrs: { classes: ['k'] }, lang: 'de',
      fallback: [{ type: 'paragraph', children: [text] }] } as const
    const bare = { type: 'inline_extension', name: 'demo.x', version: '1', children: [], fallback: [text] } as const
    const lowered = (child: object): Node | undefined => {
      const tree = structuredClone(parse('{$s}: x\n\n:term[{{ $s }}]\n', { extensions: glossary().extensions })) as DocumentNode
      tree.extensions = [{ name: 'carve.term', version: '1', required: false, slots: ['text'] },
        ...['demo.box', 'demo.x'].map((name) => ({ name, version: '1', required: false, slots: [] }))]
      const definition = tree.children[0]
      if (definition?.type !== 'snippet_definition') throw new Error('no definition')
      definition.children = [child as Inline]
      expect(renderWithDiagnostics(tree, options(glossary())).diagnostics.map((entry) => entry.code)).not.toContain('extension-transform-failed')
      const view = renderView(tree, options(glossary()))
      expect(extensionsInFallbacks(view)).toBe(0)
      const paragraph = view.children[1]
      const term = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined
      return term?.type === 'inline_extension' ? term.fallback?.[0] : undefined
    }
    expect(lowered(bare)).toMatchObject(text)
    expect(lowered({ ...bare, dir: 'rtl' })).toMatchObject({ type: 'span', dir: 'rtl', children: [text] })
    expect(lowered({ ...bare, attrs: { id: 'i' } })).toMatchObject(text)
    expect(lowered({ type: 'inline_extension', name: 'b', dir: 'rtl', children: [text] }))
      .toMatchObject({ type: 'span', dir: 'rtl', attrs: { classes: ['ext-b'] } })
    expect(lowered({ type: 'image', src: 'u', alt: 'a', longDescription: [block] })).toMatchObject({
      longDescription: [{ type: 'div', lang: 'de', attrs: { classes: ['k'] }, children: [{ type: 'paragraph' }] }] })
    expect(lowered({ type: 'citation_group', raw: '[@a, x]', children: [{ type: 'citation', key: 'a', namespace: 'citation',
      locator: { label: 'page', children: [bare] } }] })).toMatchObject({ children: [{ locator: { label: 'page', children: [text] } }] })
  })

  it('leaves no extension in a fallback, whatever the host and the snippet', () => {
    const settings = options(glossary(), index(), citations(), tabs())
    const hosts = ['See :term[{{ $s }}].', '> - :b[:term[x {{ $s }}]]', '= H :index[{{ $s }}]', '|= a |\n| :term[{{ $s }}] |',
      ':::: tabs\n::: tab "A {{ $s }}"\n:term[{{ $s }}]\n:::\n::: tab "B"\n{{ $s }}\n:::\n::::',
      '::::: tabs\n:::: tab "A"\n::: details "T {{ $s }}"\n{{ $s }}\n:::\n::::\n:::::', '::: glossary\n:: B\n: {{ $s }} :term[{{ $s }}]\n:::']
    const snippets = [':term[API]', ':b[:term[API]]', ':index[API]', ':cite[a]', '^[:term[API]]', '[:term[API]](u)', '{{ $t }}', ':term[{{ $t }}]']
    for (const host of hosts) for (const snippet of snippets) {
      const input = `{.d}\n{$s}: ${snippet}\n{$t}: *:term[API]*\n\n${host}\n`
      const view = renderView(input, settings)
      expect(extensionsInFallbacks(view), input).toBe(0)
      for (const roundtrip of [false, true]) {
        expect(renderWithDiagnostics(input, { ...settings, roundtrip }).diagnostics
          .filter((entry) => entry.code === 'extension-transform-failed'), input).toEqual([])
      }
    }
  })
})
