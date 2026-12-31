import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { CarveExportError, toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const CODE = 'markdown-metadata-dropped'
const run = (source: string, files: Record<string, string> = {}): ReturnType<typeof toMarkdown> =>
  toMarkdown(parse(source, { includes: { resolver: ({ path }) => ({ id: path, text: files[path] ?? '' }) } }))
const lost = (result: ReturnType<typeof toMarkdown>): [string, string | undefined, string | undefined][] =>
  result.diagnostics.map(({ code, path, file }) => [code, path, file])

describe('Markdown export of metadata blocks (C2-T-086, carve#8932)', () => {
  it('CC-9615, CC-9618: leaves out and reports a block behind the frontmatter', () => {
    const source = '---\nx: 1\n---\n\nText.\n\n---yaml\na: b\n---\n\nMore.\n'
    const tree = parse(source)
    const result = toMarkdown(tree)
    expect(result.output).toBe('---\nx: 1\n---\n\nText.\n\nMore.\n')
    expect(result.diagnostics).toEqual([{
      code: CODE, severity: 'warning', channel: 'render-loss', path: '/children/2',
      message: 'Dropped a metadata block that is not the leading frontmatter in Markdown',
      range: { startOffset: source.indexOf('---yaml'), endOffset: source.indexOf('\n\nMore') },
    }])
    expect(() => toMarkdown(tree, { strictLosses: true })).toThrow(CarveExportError)
    expect(tree.children).toHaveLength(4)
  })

  it('CC-9616: never moves a later block to the top', () => {
    const result = run('Text.\n\n---yaml\na: b\n---\n\nMore.\n')
    expect(result.output).toBe('Text.\n\nMore.\n')
    expect(lost(result)).toEqual([[CODE, '/children/1', undefined]])
  })

  it('CC-9617: reports two blocks in source order', () => {
    const result = run('Text.\n\n---yaml\na: b\n---\n\nMore.\n\n---toml\nc = 1\n---\n')
    expect(result.output).toBe('Text.\n\nMore.\n')
    expect(lost(result)).toEqual([[CODE, '/children/1', undefined], [CODE, '/children/3', undefined]])
  })

  it('CC-9619: reports no loss for the leading frontmatter', () => {
    const source = '---\nx: 1\n---\n\nText.\n'
    expect(toMarkdown(parse(source), { strictLosses: true })).toEqual({ output: source, diagnostics: [], suppressedDiagnostics: 0 })
  })

  it('CC-9620: starts the range at the attribute line and adds no entry for the attributes', () => {
    const source = 'Text.\n\n{#ch1}\n---yaml\na: b\n---\n\nMore.\n'
    const result = run(source)
    expect(result.output).toBe('Text.\n\nMore.\n')
    expect(lost(result)).toEqual([[CODE, '/children/1', undefined]])
    expect(result.diagnostics[0]?.range?.startOffset).toBe(source.indexOf('{#ch1}'))
  })

  it.each([
    ['behind a paragraph', 'Top.\n\n{{ c.crv }}\n', 'Top.\n\nChapter.\n', '/children/1'],
    ['on the first line', '{{ c.crv }}\n', 'Chapter.\n', '/children/0'],
    ['in a block quote', '> {{ c.crv }}\n', '> Chapter.\n', '/children/0/children/0'],
  ])('CC-9621: reports every block of an include %s', (_name, source, output, path) => {
    const result = run(source, { 'c.crv': '---\nt: c\n---\n\nChapter.\n\n---yaml\nz: 1\n---\n' })
    expect(result.output).toBe(output)
    expect(lost(result)).toEqual([[CODE, `${path}/children/0`, 'c.crv'], [CODE, `${path}/children/2`, 'c.crv']])
  })

  it('writes nothing for a document that holds only a comment and a later block', () => {
    const result = run('%% note\n\n---yaml\na: b\n---\n')
    expect(result.output).toBe('')
    expect(lost(result)).toEqual([[CODE, '/children/1', undefined]])
  })

  it('writes the blocks around it as if it were not there', () => {
    expect(run('- a\n\n---yaml\nx: 1\n---\n\n- b\n').output).toBe('- a\n\n* b\n')
  })

  it.each(['article', 'comment', 'minimal'] as const)('reports each block once under the profile %s', (profile) => {
    const tree = parse('![a](b.png)\n\n---yaml\na: b\n---\n\nMore.\n')
    const { output, diagnostics } = toMarkdown(tree, { profile })
    expect(output).not.toContain('a: b')
    expect(diagnostics.filter(({ path }) => path === '/children/1')).toHaveLength(1)
  })

  it('does not take a block for the leading one where the profile empties the block above it', () => {
    const { output, diagnostics } = toMarkdown(parse('```=html\n```\n\n---yaml\na: b\n---\n\nText.\n'), { profile: 'article' })
    expect(output).toBe('Text.\n')
    expect(diagnostics.map(({ code }) => code)).toEqual(['profile-construct-degraded', CODE])
  })

  it('reports a block of a file that a repeated note definition includes', () => {
    const source = 'a[^n]\n\n[^n]: one\n\n[^n]: two\n\n    {{ c.crv }}\n'
    const result = run(source, { 'c.crv': '---\nt: c\n---\n\nChapter.\n' })
    expect(result.output).toBe('a[^n]\n\n[^n]: one\n')
    expect(lost(result)).toEqual([[CODE, '/children/2/children/1/children/0', 'c.crv']])
  })

  it('reports a block once where a snippet refers to a note inside a repeated definition', () => {
    const files = { 'define.crv': '{$s}: x[^1]\n\n[^1]: note B\n\n    {{ c.crv }}\n', 'c.crv': '---\nt: c\n---\n\nChapter.\n' }
    const result = run('a[^1] {{ $s }}\n\n[^1]: note A\n\n[^1]: lost\n\n    {{ define.crv }}\n', files)
    expect(result.output).toContain('Chapter.')
    expect(lost(result)).toHaveLength(1)
  })

  it('reports the second place of an object that is also the leading frontmatter', () => {
    const tree = parse('---\na: b\n---\n\nText.\n')
    const [first] = tree.children
    if (first !== undefined) tree.children.push(first)
    const { output, diagnostics } = toMarkdown(tree)
    expect(output).toBe('---\na: b\n---\n\nText.\n')
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([[CODE, '/children/2']])
    expect(tree.children[0]).toBe(first)
  })

  it('leaves the plain-text and ANSI exports as they are', () => {
    const tree = parse('Text.\n\n---yaml\na: b\n---\n')
    for (const write of [toPlainText, toAnsi]) expect(write(tree).diagnostics).toEqual([])
  })
})
