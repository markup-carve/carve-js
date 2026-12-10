import { describe, expect, it } from 'vitest'
import { decodeTree, encodeEnvelope, encodeTree, parse, render, renderView, renderWithDocumentTransforms, validateTree, write } from '../src/index.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'
import { parseArgs, UsageError } from '../cli/flags.ts'

const source = '{$v}: X\n\n{{ $v }}\n'

describe('C2-T-054 and C2-A-223: transient render view', () => {
  it('refuses a view envelope and a view name outside the two specified choices', () => {
    expect(() => parseArgs(['ast', '--view', 'render', '--envelope'])).toThrow(UsageError)
    expect(() => parseArgs(['ast', '--view', 'other'])).toThrow(UsageError)
    expect(parseArgs(['ast']).values['view']).toBeUndefined()
  })

  it('marks inline, block and attributed copy roots without changing the authored tree or HTML', () => {
    const inline = renderView('{$v}: X\n\nA {{ $v }} B.\n')
    const paragraph = inline.children[1]
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type === 'paragraph') {
      expect(paragraph.children[1]?.origin).toMatchObject({ kind: 'snippet', name: 'v', use: { startLine: 3 } })
      expect(paragraph.children[0]?.origin).toBeUndefined()
    }
    const block = renderView(source).children[1]
    expect(block?.type).toBe('paragraph')
    expect(block?.origin).toMatchObject({ kind: 'snippet', name: 'v', use: { startLine: 3 } })
    const attributed = renderView('{$v .tag}: X\n\nA {{ $v }} B.\n').children[1]
    expect(attributed?.type).toBe('paragraph')
    if (attributed?.type === 'paragraph') {
      expect(attributed.children[1]).toMatchObject({ type: 'span', attrs: { classes: ['tag'] },
        origin: { kind: 'snippet', name: 'v' } })
      expect(attributed.children[1]?.type === 'span' && attributed.children[1].children[0]?.origin).toBeUndefined()
    }
    expect(parse(source).children[1]?.type).toBe('snippet_use')
    expect(render(source)).toBe('<p>X</p>')
  })

  it('does not let an HTML roundtrip carrier change the returned view', () => {
    const input = '{$v}: X\n\nA {{ $v }} B.\n'
    expect(renderView(input, { roundtrip: true })).toEqual(renderView(input))
  })

  it('chains nested origins, including an outer copy with only a nested use', () => {
    const view = renderView('{$inner}: B\n{$outer}: {{ $inner }}\n\n{{ $outer }}\n')
    const outer = view.children[2]
    expect(outer?.origin?.name).toBe('outer')
    if (outer?.type === 'paragraph') {
      expect(outer.children[0]?.origin).toMatchObject({ name: 'inner', parent: { name: 'outer' } })
    }
    expect(view.children[1]?.type).toBe('snippet_definition')
  })

  it('keeps a block origin on its paragraph rather than ordinary copied children', () => {
    const view = renderView('{$v}: X *Y*\n\n{{ $v }}\n')
    const paragraph = view.children[1]
    expect(paragraph?.origin?.name).toBe('v')
    if (paragraph?.type === 'paragraph') {
      expect(paragraph.children).toHaveLength(2)
      expect(paragraph.children.every((child) => child.origin === undefined)).toBe(true)
    }
  })

  it('retains the admitted outer origin when a copied nested use is refused', () => {
    const unresolved = renderView('{$outer}: {{ $missing }}\n\nA {{ $outer }} B\n')
    const paragraph = unresolved.children[1]
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type === 'paragraph') expect(paragraph.children[1]?.origin?.name).toBe('outer')

    const cycle = renderView('{$outer}: {{ $outer }}\n\nA {{ $outer }} B\n')
    const cycleParagraph = cycle.children[1]
    expect(cycleParagraph?.type).toBe('paragraph')
    if (cycleParagraph?.type === 'paragraph') expect(cycleParagraph.children[1]?.origin?.name).toBe('outer')
  })

  it('retains the admitted outer origin when a copied nested use exceeds the node budget', () => {
    const budget = withSnippetLimits({ snippetNodes: 1 }, () => renderView(
      '{$inner}: B\n{$outer}: {{ $inner }}\n\nA {{ $outer }} B\n'))
    const budgetParagraph = budget.children[2]
    expect(budgetParagraph?.type).toBe('paragraph')
    if (budgetParagraph?.type === 'paragraph') expect(budgetParagraph.children[1]?.origin?.name).toBe('outer')
  })

  it('retains the admitted outer origin when a copied nested use exceeds the text budget', () => {
    const budget = withSnippetLimits({ derivedTextBytes: 55 }, () => renderView(
      '{$inner}: B\n{$outer}: {{ $inner }}\n\nA {{ $outer }} B\n'))
    const paragraph = budget.children[2]
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type === 'paragraph') expect(paragraph.children[1]).toMatchObject({
      type: 'text', value: '{{ $inner }}', origin: { name: 'outer' },
    })
  })

  it('keeps supplied trees unchanged and uses null where the authored use has no position', () => {
    const tree = parse(source, { positions: false })
    const before = JSON.stringify(tree)
    const view = renderView(tree)
    expect(view.children[1]?.origin).toEqual({ kind: 'snippet', name: 'v', use: null })
    expect(JSON.stringify(tree)).toBe(before)
    expect(() => validateTree(view)).toThrow('/children/1/origin')
    expect(() => decodeTree(JSON.stringify(view))).toThrow('/children/1/origin')
    expect(() => encodeTree(view)).toThrow('/children/1/origin')
    expect(() => encodeEnvelope(view)).toThrow('/children/1/origin')
    expect(() => write(view)).toThrow()
  })

  it('reports invalid supplied trees before cloning them', () => {
    const invalid = parse(source) as unknown as Record<string, unknown>
    invalid.metadata = { bad: () => true }
    expect(() => renderView(invalid as unknown as ReturnType<typeof parse>)).toThrow('/metadata/bad')
  })

  it('reports the nested path of a view origin to the interchange encoder', () => {
    const view = renderView('{$v}: X\n\nA {{ $v }} B.\n')
    expect(() => encodeTree(view)).toThrow('/children/1/children/1/origin')
  })
  it('reports the caption slot without an array index', () => {
    const view = renderView('{$v}: X\n\n![a](a.png)\n^ {{ $v }}\n')
    expect(() => encodeTree(view)).toThrow('/children/1/caption/children/0/children/0/origin')
  })

  it('retains the authored block-use position on its paragraph', () => {
    expect(renderView(source).children[1]?.pos).toEqual(parse(source).children[1]?.pos)
  })

  it('leaves refused uses without origin and leaves a later fitting use eligible', () => {
    const refused = withSnippetLimits({ snippetNodes: 0 }, () => renderView(source))
    expect(refused.children[1]?.origin).toBeUndefined()
    expect(refused.children[1]).toMatchObject({ type: 'paragraph', children: [{ value: '{{ $v }}' }] })
    const cycle = renderView('{$v}: {{ $v }}\n\n{{ $v }}\n')
    expect(cycle.children[1]?.origin?.name).toBe('v')
    if (cycle.children[1]?.type === 'paragraph') expect(cycle.children[1].children[0]?.origin).toBeUndefined()
  })

  it('includes definitions before expansion and stops before document transforms', () => {
    const input = '{{ defs.crv }}\n\n{{ $v }}\n'
    const includes = ({ path }: { path: string }) => path === 'defs.crv'
      ? { text: '{$v}: X\n', id: path } : { error: 'not-found' as const }
    const view = renderView(input, { includes })
    expect(view.children[1]?.origin?.name).toBe('v')
    expect(render(input, { includes })).toBe('<p>X</p>')
    const changed = renderWithDocumentTransforms(source, [{ name: 'append', transform: (tree) => {
      tree.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'later' }] })
      return tree
    } }])
    expect(changed.html).toContain('<p>later</p>')
    expect(renderView(source).children).toHaveLength(2)
  })

  it('keeps reference resolution and nested container slots in the returned view', () => {
    const input = '{$v}: [site][]\n\n[site]: https://example.test\n\n> - A {{ $v }} B.\n'
    const view = renderView(input)
    const quote = view.children.find((node) => node.type === 'block_quote')
    expect(quote?.type).toBe('block_quote')
    if (quote?.type !== 'block_quote') return
    const list = quote.children[0]
    expect(list?.type).toBe('list')
    if (list?.type !== 'list') return
    const item = list.children[0]
    const paragraph = item?.type === 'list_item' ? item.children[0] : undefined
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type === 'paragraph') expect(paragraph.children[1]).toMatchObject({
      type: 'link', href: 'https://example.test', origin: { name: 'v' },
    })
  })
})
