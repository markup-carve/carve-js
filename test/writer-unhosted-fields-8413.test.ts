// C2-W-117: a text and a non-breaking space lose attrs, lang and dir at the field, and nothing else changes.
import { describe, expect, it } from 'vitest'
import { type Block, type DocumentNode, type Inline } from '../src/ast.ts'
import { mermaid } from '../public/extensions.ts'
import { divSource } from '../src/extensions/claims.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const FIELDS = { attrs: { classes: ['k'] }, lang: 'de', dir: 'rtl' } as const
type Name = keyof typeof FIELDS

const text = (value: string, ...names: Name[]): Inline =>
  ({ type: 'text', value, ...Object.fromEntries(names.map((name) => [name, FIELDS[name]])) }) as Inline
const documentOf = (...children: Block[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const nbsp = (...names: Name[]): Inline => {
  const { value: _, ...fields } = text('', ...names) as { value: string }
  return { ...fields, type: 'non_breaking_space' } as Inline
}
const written = (document: DocumentNode): [source: string, losses: string[]] => {
  const output = writeWithDiagnostics(document)
  return [output.source, output.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}
const lost = (...paths: string[]): string[] => paths.map((path) => `field-unspellable ${path}`)

describe('carve#8413: a node without an attribute block loses its fields alone', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['before a code span', [text('a', 'attrs'), { type: 'code', value: 'x' }], 'a`x`', ['0/attrs']],
    ['before a text', [text('a', 'attrs'), text('b')], 'ab', ['0/attrs']],
    ['behind a text', [text('b'), text('a', 'attrs')], 'ba', ['1/attrs']],
    ['in both texts', [text('a', 'attrs'), text('b', 'lang')], 'ab', ['0/attrs', '1/lang']],
    ['with every field', [text('a', 'dir', 'lang', 'attrs')], 'a', ['0/attrs', '0/lang', '0/dir']],
    ['in spaces that end the line', [text('a'), text(' ', 'attrs')], 'a', ['1/attrs']],
    ['of an empty text', [text('a'), text('', 'lang')], 'a', ['1/lang']],
    ['of a non-breaking space', [text('a'), nbsp('attrs', 'dir'), text('b')], 'a\\ b', ['1/attrs', '1/dir']],
  ])('%s', (_, children, source, paths) => {
    expect(written(documentOf(paragraph(...children)))).toEqual([source + '\n', lost(...paths.map((path) => `/children/0/children/${path}`))])
  })

  it('of a non-breaking space that ends the line, beside the loss of the space itself', () => {
    const [plain, [other]] = written(documentOf(paragraph(text('a'), nbsp())))
    expect(written(documentOf(paragraph(text('a'), nbsp('lang'))))).toEqual([plain, [other, ...lost('/children/0/children/1/lang')]])
  })

  it('in every inline slot', () => {
    const hosts: [Block, string][] = [
      [{ type: 'heading', level: 2, children: [text('a', 'lang')] } as Block, '/children/0/children/0/lang'],
      [paragraph({ type: 'link', href: 'u', children: [text('a', 'attrs')] } as Inline), '/children/0/children/0/children/0/attrs'],
      [paragraph({ type: 'span', attrs: { classes: ['s'] }, children: [text('a', 'dir')] } as Inline), '/children/0/children/0/children/0/dir'],
      [{ type: 'admonition', kind: 'note', title: [text('t', 'lang')], children: [paragraph(text('b'))] } as Block, '/children/0/title/0/lang'],
    ]
    for (const [host, path] of hosts) expect(written(documentOf(host))[1]).toEqual(lost(path))
  })

  it('writes the source of the same tree without the fields', () => {
    const values = ['a', ' ', 'a ', '*b*', '', '[x]', 'a\n\nb', '\\', '{.c}', '| x']
    const siblings: Inline[] = [{ type: 'code', value: 'c' }, text('z'), { type: 'strong', children: [text('s')] }, { type: 'soft_break' }]
    for (const value of values) for (const name of ['attrs', 'lang', 'dir'] as const) for (const next of siblings) {
      const [source, losses] = written(documentOf(paragraph(text('x '), text(value, name), next, text('end'))))
      const [plain, others] = written(documentOf(paragraph(text('x '), text(value), next, text('end'))))
      expect(source).toBe(plain)
      expect(losses.filter((entry) => !others.includes(entry)), JSON.stringify([value, name, next])).toEqual(lost(`/children/0/children/1/${name}`))
      expect(losses).toHaveLength(others.length + 1)
    }
  })

  it('keeps the supplied tree and the check option apart', () => {
    const document = documentOf(paragraph(text('a', 'attrs')))
    const before = JSON.stringify(document)
    expect(writeWithDiagnostics(document, { check: false }).diagnostics).toEqual(writeWithDiagnostics(document).diagnostics)
    expect(JSON.stringify(document)).toBe(before)
  })

  it('keeps an extension whose transform gives a text with a field', () => {
    const box: ExtensionDefinition = { name: 'test.box', version: '1', props: {}, slots: { title: { kind: 'inline', optional: true } },
      matcher: { form: 'div', name: 'box' }, transform: (claim) => claim.form !== 'div' ? null : { type: 'block_extension',
        name: 'test.box', version: '1', children: claim.node.children, fallback: claim.node.children,
        slots: { title: [{ type: 'text', value: 'Title', lang: 'de' }] }, source: divSource(claim.node, claim.name) } }
    const source = '::: box\nx\n:::\n'
    const tree = parse(source, { extensions: [box] })
    expect(writeWithDiagnostics(tree, { extensions: [box] })).toMatchObject({ source, diagnostics: [] })
    const changed = structuredClone(tree)
    changed.children.push(paragraph(text('a', 'lang')))
    const host = changed.children[0]
    if (host?.type !== 'block_extension') throw new Error('expected an extension')
    host.fallback = [paragraph(text('y', 'dir'))]
    const output = writeWithDiagnostics(changed, { extensions: [box] })
    expect(output.source).toBe('y\n\na\n')
    expect(output.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toEqual([
      'structure-unspellable /children/0', ...lost('/children/0/fallback/0/children/0/dir', '/children/1/children/0/lang'),
    ])
  })

  it('reports a field in the caption of a claimed code block', () => {
    const { extensions } = mermaid()
    const source = '```mermaid\na\n```\n^ Cap\n'
    const tree = parse(source, { extensions })
    const fence = tree.children[0]?.type === 'block_extension' ? tree.children[0].fallback[0] : undefined
    if (fence?.type !== 'code_block' || fence.caption === undefined) throw new Error('expected a captioned fence')
    fence.caption.children = [paragraph(text('Cap', 'lang'))]
    for (const options of [{}, { extensions }]) {
      const output = writeWithDiagnostics(tree, options)
      expect(output.source).toBe(source)
      expect(output.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`))
        .toEqual(lost('/children/0/fallback/0/caption/children/0/children/0/lang'))
    }
  })

  it('still writes an attribute block at a node that hosts one', () => {
    const source = '*a*{.k}\n'
    expect(written(parse(source))).toEqual([source, []])
  })
})
