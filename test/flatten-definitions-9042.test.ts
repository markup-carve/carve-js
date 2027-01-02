import { describe, expect, it } from 'vitest'
import { CarveWriteError, type DocumentNode, type IncludeResolver, type Node, parse, render } from '../src/index.ts'
import { detailsExtension, spoilerExtension } from '../public/extensions.ts'
import { tabsExtensions } from '../src/extensions/tabs.ts'
import { flatten } from '../src/flatten.ts'

const files: Record<string, string> = {
  'spoiler.crv': 'x[^n]\n\n[^n]: :spoiler[secret]\n',
  'a.crv': 'hi[^n]\n\n[^n]: note\n', 'b.crv': 'ho[^m]\n\n[^m]: other\n', 'only.crv': '[^n]: note\n', 's.crv': 'v {{ $v }}\n\n{$v}: one\n',
  'all.crv': 'f[^f] [l] HTML\n\n[^f]: note\n\n{.k}\n[l]: /u\n\n*[HTML]: Hyper\n\n{$s}: snip\n\n{.m}\n---yaml\nk: v\n---\n\nend {{ $s }}\n',
  'head.crv': '---\nt: 1\n---\nhi\n\n---toml\nk = 1\n---\n', 'nest.crv': '> in[^o]\n>\n> {{ a.crv }}\n\n[^o]: outer\n',
  'notenest.crv': 'x[^p]\n\n[^p]: {{ a.crv }}\n\n[^z]: last\n', 'para.crv': 'plain\n', 'empty.crv': '',
}
const resolver: IncludeResolver = ({ path }) => Object.hasOwn(files, path) ? { text: files[path]!, id: path } : { error: 'not-found' }
const includes = { resolver, file: 'main.crv' }
const flat = (source: string) => flatten(parse(source, { includes }))
const NOTE = '\n[^n]: note\n'

describe('a definition that an include brings into a container (C2-T-047, C2-A-052)', () => {
  it.each([
    ['a quote', '> {{ a.crv }}\n', '> hi[^n]\n' + NOTE],
    ['an item', '- x\n\n  {{ a.crv }}\n', '- x\n\n  hi[^n]\n' + NOTE],
    ['a div', '::: d\n{{ a.crv }}\n:::\n', '::: d\nhi[^n]\n:::\n' + NOTE],
    ['an item in a quote', '> - {{ a.crv }}\n', '> - hi[^n]\n' + NOTE],
    ['a description', ':: t\n: {{ a.crv }}\n', ':: t\n: hi[^n]\n' + NOTE],
    ['a footnote body', 'x[^q]\n\n[^q]: {{ a.crv }}\n\ny\n', 'x[^q]\n\n[^q]: hi[^n]\n' + NOTE + '\ny\n'],
    ['a class-form tabs block', ':::: tabs\n::: tab "A"\n{{ a.crv }}\n:::\n::: tab "B"\n{{ b.crv }}\n:::\n::::\n\nend\n',
      ':::: tabs\n::: tab "A"\nhi[^n]\n:::\n\n::: tab "B"\nho[^m]\n:::\n::::\n' + NOTE + '\n[^m]: other\n\nend\n'],
    ['two includes in one block', '> {{ a.crv }}\n>\n> {{ b.crv }}\n\nend\n',
      '> hi[^n]\n>\n> ho[^m]\n' + NOTE + '\n[^m]: other\n\nend\n'],
    ['a file with a definition only', '> x\n>\n> {{ only.crv }}\n\nend\n', '> x\n' + NOTE + '\nend\n'],
    ['a container in an included file', '{{ nest.crv }}\n\nend\n', '> in[^o]\n>\n> hi[^n]\n' + NOTE + '\n[^o]: outer\n\nend\n'],
    ['a nested include', '- {{ nest.crv }}\n\nend\n', '- > in[^o]\n  >\n  > hi[^n]\n' + NOTE + '\n[^o]: outer\n\nend\n'],
    ['a note whose body holds an include', '> {{ notenest.crv }}\n', '> x[^p]\n\n[^p]: hi[^n]\n' + NOTE + '\n[^z]: last\n'],
    ['every kind, in source order', '> {{ all.crv }}\n\nend\n', '> f[^f] [l] HTML\n>\n> end {{ $s }}\n\n' +
      '[^f]: note\n\n{.k}\n[l]: /u\n\n*[HTML]: Hyper\n\n{$s}: snip\n\n{.m}\n---yaml\nk: v\n---\n\nend\n'],
    ['a later metadata block, without the frontmatter', '> {{ head.crv }}\n', '> hi\n\n---toml\nk = 1\n---\n'],
    ['a definition before one of the main file', '> {{ s.crv }}\n\n{$v}: two\n', '> v {{ $v }}\n\n{$v}: one\n\n{$v}: two\n'],
  ])('stands behind the outermost block: %s', (_name, source, expected) => {
    expect(flat(source)).toEqual({ source: expected, same: true })
  })

  it.each([
    ['an item', '- {{ only.crv }}\n- b\n', '- %%\n- b\n'],
    ['a task item', '- [x] {{ only.crv }}\n', '- [x] %%\n'],
    ['an item that held an empty file', '- {{ empty.crv }}\n- b\n', '- %%\n- b\n'],
    ['a description', ':: t\n: {{ only.crv }}\n', ':: t\n: %%\n'],
    ['a note', 'x[^q]\n\n[^q]: {{ only.crv }}\n', 'x[^q]\n\n[^q]: {%%}\n'],
  ])('leaves an empty comment in %s that held nothing else (C2-M-063, C2-M-116)', (_name, source, expected) => {
    const moved = source.includes('only.crv') ? NOTE : ''
    expect(flat(source)).toEqual({ source: expected + moved, same: true })
  })

  it.each([
    ['its text without its note', '- [x] {{ a.crv }}\n', 'hi'],
    ['the text of a nested block without its note', '- [x] > {{ a.crv }}\n', 'hi'],
    ['the default where only a note is included', '- [x] {{ only.crv }}\n', 'Task'],
  ])('names a task item by %s (C2-H-032, C2-H-174)', (_name, source, label) => {
    expect(render(source, { includes })).toContain(`aria-label="${label}"`)
  })

  it('stays at its place for an include at the top level', () => {
    expect(flat('{{ all.crv }}\n\n> q\n')).toEqual({ source: `${files['all.crv']!}\n> q\n`, same: true })
  })

  it('reports one key twice (C2-T-048)', () => {
    expect(flat('> {{ a.crv }}\n\n> {{ a.crv }}\n').same).toBe(false)
  })

  it('leaves a quote or a div without content where the file holds definitions only', () => {
    expect(flat('> {{ only.crv }}\n\nend\n')).toEqual({ source: '>\n' + NOTE + '\nend\n', same: true })
    expect(flat('::: d\n{{ only.crv }}\n:::\n\nend\n')).toEqual({ source: '::: d\n\n:::\n' + NOTE + '\nend\n', same: true })
  })

  /** The losses for which flatten writes no source (C2-T-048, C2-W-134). */
  const losses = (run: () => unknown): (string | undefined)[][] => {
    try { run() }
    catch (error) {
      if (error instanceof CarveWriteError) return error.diagnostics.map(({ code, path }) => [code, path])
      throw error
    }
    return []
  }

  const supplied = (children: Node[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children } as unknown as DocumentNode)
  const tree = (source: string): Node[] => parse(source, { positions: false }).children as Node[]
  const include = (path: string, children = tree(files[path]!)): Node => ({ type: 'include', path, file: path, children }) as unknown as Node

  const table = (cell: Node): Node => {
    const [found] = tree('| a | b |\n') as unknown as { children: { children: { children: { children: Node[] }[] }[] }[] }[]
    found!.children[0]!.children[0]!.children[0]!.children = [cell]
    return found as unknown as Node
  }

  it('moves the definitions of a table cell, which has no source for its blocks', () => {
    expect(losses(() => flatten(supplied([table(include('a.crv')), ...tree('end\n')]))))
      .toEqual([['structure-unspellable', '/children/0/children/0/children/0/children/0']])
  })

  it('leaves an empty cell where the file holds definitions only', () => {
    expect(flatten(supplied([table(include('only.crv')), ...tree('end\n')])).source).toBe('| | b |\n\n[^n]: note\n\nend\n')
  })

  it('moves a citation definition, which has no source', () => {
    const definition = { type: 'citation_definition', key: 'k', namespace: 'citation', children: [{ type: 'text', value: 'A book' }] }
    const quote = { type: 'block_quote', children: [include('para.crv', [...tree('plain\n'), definition as unknown as Node])] }
    expect(losses(() => flatten(supplied([quote as unknown as Node, ...tree('end\n')])))).toContainEqual(['structure-unspellable', '/children/1'])
  })

  it('does not throw for a claimed tabs block, whose recorded body keeps the directive', () => {
    const document = parse(':::: tabs\n::: tab "A"\n{{ a.crv }}\n:::\n::::\n', { includes, extensions: tabsExtensions })
    const result = flatten(document)
    expect(result.same).toBe(false)
    expect(result.source.split('[^n]: note')).toHaveLength(2)
  })

  it('keeps a definition that only the fallback of an extension holds, once', () => {
    const document = parse('::: details "T"\n{{ a.crv }}\n:::\n', { includes, extensions: [detailsExtension] })
    const [block] = JSON.parse(JSON.stringify(document.children)) as [DocumentNode['children'][number] & { fallback: Node[] }]
    const included = block.fallback.find((node) => node.type === 'include') as unknown as { children: { key?: string }[] }
    const own = included.children.find((node) => node.key === 'n')!
    included.children.push({ ...own, key: 'o' })
    const { source } = flatten({ ...document, children: [block] })
    expect(source.split('\n').filter((line) => line.startsWith('[^'))).toEqual(['[^n]: note', '[^o]: note'])
  })

  it('writes a definition once whose fallback holds the core form of an extension', () => {
    const document = parse('::: details "T"\n{{ spoiler.crv }}\n:::\n', { includes, extensions: [detailsExtension, spoilerExtension] })
    expect(flatten(document).source.split('\n').filter((line) => line.startsWith('[^'))).toEqual(['[^n]: :spoiler[secret]'])
  })

  it('refuses a definition that is nested too deep in an extension as too deep', () => {
    const chain = Object.fromEntries(Array.from({ length: 15 }, (_, at) => [
      `${at}.crv`, `${at === 0 ? 'x[^n]\n\n[^n]: ' : ''}${'> '.repeat(190)}${at === 14 ? 'x' : `{{ ${at + 1}.crv }}`}\n`,
    ]))
    const document = parse('::: details "T"\n{{ 0.crv }}\n:::\n', {
      extensions: [detailsExtension], includes: { file: 'main.crv', resolver: ({ path }) => ({ text: chain[path]!, id: path }) },
    })
    let reason: unknown
    try {
      flatten(document)
    } catch (error) {
      reason = (error as { reason?: unknown }).reason
    }
    expect(reason).toBe('too-deep')
  })

  it('keeps the tree it was given', () => {
    const document = parse('> {{ a.crv }}\n', { includes })
    const before = [JSON.stringify(document), render(document)]
    flatten(document)
    expect([JSON.stringify(document), render(document)]).toEqual(before)
  })
})
