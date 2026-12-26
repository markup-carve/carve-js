// C2-W-088, C2-W-112: text behind a node that the writer joins, drops or moves stays text (carve#8839).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import type { DocumentNode, Inline, Node } from '../src/ast.ts'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'

const PAYLOADS = ['{=html}', '{=latex}', '{.x}', '{#x}', '{onclick=x}', '](javascript:x)']

const text = (value: string): Inline => ({ type: 'text', value })
const code = (value: string): Inline => ({ type: 'code', value })
const math: Inline = { type: 'math', display: false, value: 'a' }
const cited: Node[] = [{ type: 'citation', key: 'a', namespace: 'citation' }]
const citation = (raw: string): Inline => ({ type: 'citation_group', raw, children: cited }) as Inline
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })

const tree = (...children: Inline[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] })

/** The source of a paragraph of `inlines`, and its losses. */
function write(...inlines: Inline[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree(...inlines))
  return [source, diagnostics.map(({ code: kind, path }) => `${kind} ${path}`)]
}

const read = (source: string): string => JSON.stringify(parse(source, { positions: false }))

/** The parts of `value` in one, two and three texts. */
function splits(value: string): Inline[][] {
  return [[value], [value.slice(0, 1), value.slice(1)], [value.slice(0, 2), value.slice(2, 4), value.slice(4)]]
    .map((parts) => parts.map(text))
}

const JOINED = ['structure-unspellable /children/0/children/1']

describe('text behind joined code spans', () => {
  it('stays text in an HTML import', () => {
    const { source, diagnostics } = importDocument('<p><code>a</code><code>&lt;script&gt;x&lt;/script&gt;</code>{=html}</p>', { from: 'html' })
    expect(source).toBe('`a<script>x</script>`\\{=html}\n')
    expect(diagnostics.map(({ code: kind, path }) => `${kind} ${path}`)).toEqual(JOINED)
  })

  it.each([
    ['{=html}', '`a<b>`\\{=html}\n'],
    ['{.x}', '`a<b>`\\{.x}\n'],
    ['*y*', '`a<b>`\\*y*\n'],
  ])('stays text in a supplied tree: %s', (value, source) => {
    expect(write(code('a'), code('<b>'), text(value))).toEqual([source, JOINED])
  })

  it('stays code before raw content', () => {
    expect(write(code('q'), { type: 'raw_inline', format: 'html', value: '<b>' }))
      .toEqual(['`q``<b>`\\{=html}\n', ['structure-unspellable /children/0/children/0']])
  })
})

describe('text behind a lost node', () => {
  it.each<[string, Inline[]]>([
    ['two code spans', [code('a'), code('b')]],
    ['three code spans', [code('a'), code('b'), code('c')]],
    ['an empty text between code spans', [code('a'), text(''), code('b')]],
    ['an empty mark between code spans', [code('a'), { type: 'emphasis', children: [] }, code('b')]],
    ['two math spans', [math, math]],
    ['small caps around code', [caps(code('a'))]],
    ['small caps before code', [caps(code('a')), code('b')]],
    ['a line comment behind code', [code('a'), code('b'), { type: 'comment', form: 'line', value: 'c' }]],
    ['an open bracket and code spans', [text('['), code('a'), code('b')]],
    ['an empty comment behind a bracket', [text('['), { type: 'comment', form: 'braced', value: '' }]],
    ['a citation group', [citation('[@a]')]],
    ['a citation group that reads as code', [citation('`a`')]],
    ['code with a blank line', [code('a\n\nb')]],
  ])('stays text: %s', (_, host) => {
    for (const parts of PAYLOADS.flatMap(splits)) {
      const [source] = write(...host, ...parts)
      expect(read(source), source).not.toMatch(/"(?:raw_inline|link|attrs|href)"/u)
    }
  })

  it.each<Inline>([
    { type: 'math', display: false, value: 'a\n\n[q](u){.v}' },
    { type: 'literal_inline', value: 'a\n\n[q](u){.v}' },
  ])('stays text in a value that a blank line ends: %j', (node) => {
    const [source] = write(node)
    expect(read(source), source).not.toMatch(/"(?:link|attrs|href)"/u)
  })
})

describe('text that repeats a construct of the tree, or nests deep', () => {
  const imported = (html: string): string => importDocument(html, { from: 'html' }).source

  it.each([
    ['equal attributes behind it', '<p><code>a</code><code>b</code>{.x}</p><p><code class="x">z</code></p>', '`ab`\\{.x}\n\n`z`{.x}\n'],
    ['an equal target behind it', '<p><code>a</code><code>b</code>[[c](u)](v)</p><p><a href="u">z</a></p>', '`ab`\\[\\[c](u)](v)\n\n[z](u)\n'],
    ['a split cell before it', '<table><tr><td><strong class="x">a<br>b</strong></td></tr></table><p><code>a</code><code>b</code>{.x}</p>',
      '| *a*{.x}\\ |\n+ *b*{.x} |\n\n`ab`\\{.x}\n'],
  ])('takes the backslash with %s', (_, html, source) => {
    expect(imported(html)).toBe(source)
  })

  it.each(['[', '!['])('stays text in 300 nested %s', (open) => {
    const [source] = write(code('a'), code('b'), text(`${open.repeat(300)}z${'](u)'.repeat(300)}`))
    expect(read(source)).not.toMatch(/"(?:link|image)"/u)
  })
})

describe('text before other blocks', () => {
  const written = (...children: Node[]): string =>
    writeWithDiagnostics({ type: 'document', astVersion: '3.0', children } as DocumentNode).source
  const paragraph = (...children: Inline[]): Node => ({ type: 'paragraph', children })

  it('escapes both fences of a raw block in a value, so that what follows stays', () => {
    expect(written(paragraph({ type: 'math', display: false, value: 'a\n\n```=html\n<b>\n```\nz' }), paragraph(text('q'))))
      .toBe('$`a\n\n\\```=html\n<b>\n\\```\nz`\n\nq\n')
  })

  it('gives no include beside a lost one', () => {
    expect(written({ type: 'include', path: 'a\nb' }, paragraph(text('a\n\n{{ x.crv }}')))).toBe('{{ a\nb }}\n\na\n\n\\{{ x.crv }}\n')
  })

  it.each([
    { type: 'link_reference_definition', key: 'n', namespace: 'link', href: '/n' },
    { type: 'link_reference_definition', href: '/n', key: 'n', namespace: 'link' },
  ] as const)('keeps a definition beside a lost node, whatever the order of its fields', (definition) => {
    expect(written(paragraph(text('a'), { type: 'soft_break' }), definition)).toBe('a\n\n[n]: /n\n')
  })

  it.each([
    { type: 'link_reference_definition', key: 'n]', namespace: 'link', href: '/n' },
    { type: 'link_reference_definition', href: '/n', key: 'n]', namespace: 'link' },
  ] as const)('gives no definition with the target of a lost one', (definition) => {
    expect(written(definition, paragraph(text('a\n\n[b]: /n')))).toContain('\n\\[b]: /n')
  })
})

describe('what the tree holds stays', () => {
  it('keeps raw content, a target and attributes beside a lost node', () => {
    const [source] = write({ type: 'raw_inline', format: 'html', value: '<i>' }, text(' '),
      { type: 'link', href: 'u', children: [text('t')] }, text(' '), code('a'), { type: 'code', value: 'b', attrs: { classes: ['x'] } })
    expect(source).toMatch(/^`<i>`\{=html\} \[t\]\(u\) /u)
    expect(source).not.toContain('\\')
  })

  it('keeps the bytes of a write without a loss', () => {
    const tree1 = tree(code('a'), text('{=html} {.x} *y*'))
    expect(writeWithDiagnostics(tree1).diagnostics).toEqual([])
    expect(formatWithDiagnostics(writeWithDiagnostics(tree1).source).source).toBe(writeWithDiagnostics(tree1).source)
  })
})
