// C2-H-205: the losses of a render stand in the order in which it reaches their constructs, the outer one first.
import { marked } from 'marked'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import { describe, expect, it, vi } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, render, renderWithDiagnostics } from '../public/index.ts'
import { codeGroup, fencedRender, imgFence, tableChart, tabs, tocPlacement } from '../public/extensions.ts'
import { toMarkdown } from '../public/export.ts'
import { importDocument } from '../import/src/index.ts'

const paths = (source: string): (string | undefined)[] => renderWithDiagnostics(parse(source)).diagnostics.map(({ path }) => path)

it.each([
  ['a link', '[[a]{data-marker=x}](/u){data-marker=x}\n', '/children/0/children/0', '/children/0'],
  ['a quote', '{data-marker=x}\n> [a]{data-marker=x}\n', '/children/0', '/children/0/children/0'],
  ['a table row', '|{data-marker=x} a | b |{data-marker=x}\n', '/children/0/children/0/children/0', '/children/0'],
  ['a paragraph', '{data-marker=x}\n[a]{data-marker=x}\n', '/children/0', '/children/0'],
  ['a list item paragraph', '- {data-marker=x}\n  [a]{data-marker=x}\n', '/children/0/children/0/children/0', '/children/0'],
])('C2-H-205: reports %s before its content', (_, source, outer, inner) => {
  expect(paths(source)).toEqual([outer, outer + inner])
})

it('C2-H-205: maxLosses keeps the attribute of a paragraph before a link in it', () => {
  const source = '{$v}: [b](javascript:b)\n\n{data-marker=y}\n[a](javascript:a) {{ $v }}\n'
  const { diagnostics } = renderWithDiagnostics(parse(source), { maxLosses: 2 })
  expect(diagnostics.map(({ code }) => code)).toEqual(['carrier-attribute-dropped', 'destination-denied'])
})

it('C2-A-089, C2-B-213: a column the table does not declare takes no vertical mark from the head', () => {
  const cell = (value: string, more = {}): object =>
    ({ type: 'table_cell', header: false, ...more, children: [{ type: 'cell_paragraph', children: [{ type: 'text', value }] }] })
  const row = (...children: object[]): object => ({ type: 'table_row', children })
  const tree = { type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: [{ type: 'table_column' }], children: [
    { type: 'table_head', children: [row(cell('a', { header: true }), cell('b', { header: true, align: 'left', valign: 'top' }))] },
    { type: 'table_body', children: [row(cell('1'), cell('2'))] },
  ] }] } as unknown as DocumentNode
  expect(render(tree)).toContain('<tr><td>1</td><td>2</td></tr>')
})

it('C2-H-016: the image of an image fence carries its source line last', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" data-source-line="7"/>'
  const { extensions, renderers } = imgFence({ allowInline: true })
  const options = { extensions, renderers, sourceLines: true }
  const html = (source: string): string => render(parse(source, { extensions, positions: true }), options)
  expect(html(`x\n\n\`\`\`img\n${svg}\n\`\`\`\n`)).toMatch(/<img src="[^"]*" alt="" data-source-line="3">/)
  expect(html(`{title=t}\n\`\`\`img\n${svg}\n\`\`\`\n`)).toMatch(/<img [^>]*title="t" data-source-line="1">/)
  expect(html(`{inline}\n\`\`\`img\n${svg}\n\`\`\`\n`)).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="9" data-source-line="1"/>')
  expect(html(`{inline alt=x}\n\`\`\`img\n${svg}\n\`\`\`\n`)).toBe(
    '<svg role="img" aria-label="x" xmlns="http://www.w3.org/2000/svg" width="9" data-source-line="1"/>')
})

it('C2-H-163: the Markdown export writes a link the comment profile refuses as its text', () => {
  const markdown = (source: string, options = {}): string => toMarkdown(parse(source), { profile: 'comment', ...options }).output
  expect(markdown('*a.*[/b/](javascript:1)\n')).toBe('<strong>a.</strong>b\n')
  expect(markdown('<javascript:2>\n')).toBe('javascript:2\n')
  expect(markdown('*a.*<javascript:_b_>\n')).toBe('<strong>a.</strong>javascript:\\_b\\_\n')
  expect(markdown('*a.*[b](/u)\n')).toBe('**a.**[b](/u)\n')
})

it('C2-H-016: the nav of a placed table of contents carries its source line last', () => {
  const { extensions, renderers } = tocPlacement()
  const options = { extensions, renderers, sourceLines: true }
  const html = (source: string): string => render(parse(source, { extensions, positions: true }), options)
  expect(html('::: toc\n:::\n\n= A\n')).toContain('<nav class="toc" aria-label="Table of contents" data-source-line="1">')
  expect(html('::: toc "T"\n:::\n\n= A\n')).toContain('<nav class="toc" aria-labelledby="toc-title-1" data-source-line="1">')
})

it.each([
  ['<javascript:name>@example.org', 'javascript:name<!---->@example.org'],
  ['<javascript:_b>_', 'javascript:\\_b\\_'],
  ['_<javascript:b_>', '\\_javascript:b\\_'],
  ['[a](javascript:1)@example.org', 'a<!---->@example.org'],
  ['[www](javascript:1).example.org', 'www\\.example.org'],
  ['[http](javascript:1)://e.org', 'http\\://e.org'],
  ['\\_[b\\_](javascript:1)', '\\_b\\_'],
])('C2-H-163: escapes the text of the refused link in %j with the line around it', (source, markdown) => {
  expect(toMarkdown(parse(`${source}\n`), { profile: 'comment' }).output).toBe(`${markdown}\n`)
})

it('C2-H-161: a generated name passes no filter of authored values', () => {
  const name = (source: string, { extensions, renderers }: ReturnType<typeof tabs>, sourceLines = true): string | undefined => {
    const labels = { tocNav: 'Data: C', tabsGroup: 'Data: C', codeGroup: 'Data: C' }
    const html = render(parse(source, { extensions, positions: true }), { extensions, renderers, labels, sourceLines })
    return /^ *<(?:nav|div|pre) [^>]*?(aria-label="[^"]*"(?: data-source-line="1")?)>/mu.exec(html)?.[1]
  }
  const fence = '```'
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  const label = 'aria-label="Data: C" data-source-line="1"'
  expect(name('::: toc\n:::\n\n= A\n', tocPlacement())).toBe(label)
  expect(name('::: toc\n:::\n\n= A\n', tocPlacement(), false)).toBe('aria-label="Data: C"')
  expect(name('::: tabs\n::: tab "T"\nx\n:::\n:::\n', tabs())).toBe(label)
  expect(name(`::: code-group\n${fence}js\nx\n${fence}\n:::\n`, codeGroup())).toBe(label)
  expect(name(`${fence}foo\nx\n${fence}\n`, fencedRender({ language: 'foo', label: 'Data: C' }))).toBe(label)
  expect(name('{chart=bar}\n|= a |= b |\n| x | 1 |\n^ Data: C\n', tableChart())).toBe('aria-label="Data: C"')
  // The author's own name is filtered still.
  expect(name('{aria-label="data:x"}\n::: toc\n:::\n\n= A\n', tocPlacement())).toBe('aria-label="" data-source-line="1"')
  const image = imgFence({ allowInline: true })
  expect(render(parse(`{inline alt="Data: C"}\n${fence}img\n${svg}\n${fence}\n`, { extensions: image.extensions }), image)).toContain(
    'aria-label="Data: C"')
})

describe('C2-H-163: a refused link beside other text', () => {
  type Tree = { type: string, children?: Tree[], [field: string]: unknown }
  const text = (value: string): Tree => ({ type: 'text', value })
  const mail = (address: string): Tree => ({ type: 'autolink', href: `mailto:${address}`, text: address })
  const link = (label: string): Tree => ({ type: 'link', href: 'javascript:1', children: [text(label)] })
  const markdown = (children: Tree[]): string => toMarkdown(
    { type: 'document', astVersion: '3.0', extensions: [], children: [{ type: 'paragraph', children }] } as unknown as DocumentNode,
    { profile: 'comment', urlPolicy: { deny: ['mailto', 'javascript'] } }).output
  const linked = (tree: Tree): boolean => tree.type === 'link' || tree.type === 'autolink' || (tree.children ?? []).some(linked)
  const shown = (tree: Tree): string => tree.type === 'text' ? String(tree['value'])
    : tree.type === 'autolink' ? String(tree['text']) : (tree.children ?? []).map(shown).join('')

  it('splits an address in front of an escaped underscore', () => {
    expect(markdown([text('Contact: '), mail('name@example.org'), text('_v2_')])).toBe('Contact: name<!---->@example.org\\_v2\\_\n')
    expect(markdown([mail('name@example.org'), text('._')])).toBe('name<!---->@example.org._\n')
    expect(markdown([mail('name@example.org'), text('-_')])).toBe('name@example.org-_\n')
  })

  it.each(['a@b._c', 'a@b.-c', 'a@.b', 'a@b.c._', 'a@b.c.-'])('splits %s, which one of the readers links', (address) => {
    expect(markdown([text(address)])).toBe(`${address.replace('@', '<!---->@')}\n`)
  })

  it('leaves no address that Micromark, mdast-util-gfm-autolink-literal or Marked links', () => {
    const readers: ((source: string) => boolean)[] = [
      (source) => micromark(source, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true }).includes('<a '),
      (source) => linked(fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as unknown as Tree),
      (source) => String(marked.parse(source)).includes('<a '),
    ]
    const ends = (length: number): string[] => length === 0 ? [''] : ends(length - 1).flatMap((end) => ['b', '.', '_', '-', '7'].map((one) => end + one))
    const lines = [...ends(3).map((end) => [text(`a@${end}`)]),
      ...ends(2).flatMap((end) => [[text('_'), mail('a@b.c'), text(`${end}_`)], [text('_ a'), link('@b'), text(`.c${end} _`)]])]
    expect(lines.map(markdown).filter((written) => readers.some((links) => links(written)))).toEqual([])
  })

  it('looks for the underscores of a refused link as often at each depth of its marks', () => {
    const searchesAt = (depth: number): number => {
      let children = [text('_a '.repeat(10))]
      for (let level = 0; level < depth; level++) children = [{ type: 'strong', children: [...children, text('x')] }]
      const search = vi.spyOn(String.prototype, 'indexOf')
      try {
        markdown([{ type: 'link', href: 'javascript:1', children }, text(' a@b.org')])
        return search.mock.calls.filter(([sought]) => sought === '_').length
      } finally {
        search.mockRestore()
      }
    }
    expect(searchesAt(1)).toBeGreaterThan(0)
    expect(searchesAt(80)).toBe(searchesAt(1))
  })

  const sides = ['', '_', '_v2_', 'x', '_x', '.', '.org', '._', '.a_', '@e.org_v_', 'www.', '://e.org', '-_', '@']
  const marks: [string, (inner: Tree[]) => Tree[]][] = [
    ['a paragraph', (inner) => inner],
    ['a strong', (inner) => [{ type: 'strong', children: inner }]],
    ['a span between underscores', (inner) => [text('_'), { type: 'span', attrs: { classes: ['s'] }, children: inner }, text('b_')]],
    ['an emphasis between underscores', (inner) => [text('_'), { type: 'emphasis', children: inner }, text('_')]],
  ]
  it.each(marks)('reads back as the same text without a link in %s', (_name, around) => {
    const labels = [mail('name@example.org'), mail('_n@e_x.org'), link('www'), link('www.e.org'), link('http'), link('n@e'), link('_b')]
    const wrong = labels.flatMap((label) => sides.flatMap((front) => sides.flatMap((back) => ['', '_'].flatMap((end) => {
      const children = around([text(front), label, text(back), text(end)].filter((node) => node['value'] !== ''))
      const written = markdown(children)
      const read = importDocument(written, { from: 'gfm' }).tree as unknown as Tree
      const expected = children.map(shown).join('')
      return linked(read) || shown(read) !== expected ? [written] : []
    }))))
    expect(wrong).toEqual([])
  })
})
