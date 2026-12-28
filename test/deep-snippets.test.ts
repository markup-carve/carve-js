import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { colorSwatch } from '../public/extensions.ts'
import { type Node, parse, renderDiff, text, treesEqual } from '../src/index.ts'

/** `count` snippets, each used inside `levels` spans of the one before it. */
const nested = (count: number, levels: number, inner: string): string =>
  `${Array.from({ length: count }, (_, at) =>
    `{$s${at}}: ${'['.repeat(levels)}${at === count - 1 ? inner : `{{ $s${at + 1} }}`}${']{.x}'.repeat(levels)}`).join('\n')}

See {{ $s0 }}
`

/** Runs `code` in a new process: a warmed-up one has smaller stack frames, which hides an overflow. */
const fresh = (code: string): string => execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
  `import { parse, renderDiff } from './src/index.ts'
import { toMarkdown } from './src/export/index.ts'
const nested = ${nested.toString()}
${code}`], { encoding: 'utf8' })

describe('deeply nested snippets', () => {
  it('are written to Markdown', () => {
    expect(fresh('console.log(toMarkdown(parse(nested(6, 160, "X"))).output)')).toBe('See X\n\n')
  }, 60_000)

  it('keep the depth limit of the exports', () => {
    expect(fresh('try { toMarkdown(parse(nested(16, 198, "X"))) } catch (error) { console.log(error.message) }'))
      .toContain('nested deeper than 1000 levels')
  }, 60_000)

  it('are compared by renderDiff', () => {
    const levels = 16 * 198
    const same = JSON.parse(fresh(`const old = parse(nested(16, 198, "X"))
console.log(JSON.stringify([parse(nested(16, 198, "X")), parse(nested(16, 198, "Y")), parse("See\\n")].map((next) => renderDiff(old, next))))`)) as string[]
    const spans = (inner: string): string => `${'<span class="x">'.repeat(levels)}${inner}${'</span>'.repeat(levels)}`
    expect(same).toEqual([`<p>See ${spans('X')}</p>`, `<p>See ${spans('<del class="carve-diff">X</del><ins class="carve-diff">Y</ins>')}</p>`,
      `<p>See<del class="carve-diff"> </del><del class="carve-diff">${spans('X')}</del></p>`])
  }, 60_000)

  it('are compared by treesEqual and in the title of a highlighted code block', () => {
    expect(JSON.parse(fresh(`import { renderView, treesEqual } from './src/index.ts'
const view = (inner) => renderView(nested(16, 198, inner))
const code = (value) => {
  const tree = parse(nested(16, 198, 'X'))
  tree.children.push({ type: 'code_block', value, title: parse('a {{ $s0 }}').children[0].children })
  return tree
}
const diff = renderDiff(code('a'), code('b'), { codeBlockRenderer: (_node, html) => html })
console.log(JSON.stringify([treesEqual(view('X'), view('X')), treesEqual(view('X'), view('Y')), diff.includes('<ins')]))`)))
      .toEqual([true, false, true])
  }, 60_000)

  it('refuses to compare trees that hold themselves', () => {
    const cycle = (): Node => {
      const node: Node & { self?: Node } = { type: 'text', value: 'a' }
      node.self = node
      return node
    }
    expect(() => treesEqual(cycle(), cycle())).toThrow(RangeError)
  })

  it.each(['{.x}', '{k=v}'])('render unchanged content once per diff, not once per level (%s)', (attributes) => {
    const calls = (levels: number): number => {
      let count = 0
      const source = (word: string): string => nested(2, levels, `${word} :color[red]`).replaceAll('{.x}', attributes)
      const { extensions } = colorSwatch()
      renderDiff(parse(source('X'), { extensions }), parse(source('Y'), { extensions }), {
        extensions, renderers: { 'carve.colorSwatch': { version: '1', render: () => { count++; return text('leaf') } } },
      })
      return count
    }
    expect(calls(1)).toBeGreaterThan(0)
    expect(calls(60)).toBe(calls(1))
  })
})
