import { describe, expect, it } from 'vitest'
import { parse, render, writeWithDiagnostics } from '../src/index.ts'

function variant(index: number): { source: string, shouldOpen: boolean, roundtrip: boolean } {
  const contents = [']', '[', 'x]y', 'x[y', 'x\\]y', '[x]', 'a]b[c', 'x']
  const hosts = [(line: string) => line, (line: string) => `- ${line}`, (line: string) => `> ${line}`,
    (line: string) => `::: box\n${line}:::\n`]
  const ticks = '`'.repeat(1 + index % 4)
  const inner = contents[Math.floor(index / 4) % contents.length]!
  const nested = '['.repeat(Math.floor(index / 32) % 4)
  const closing = ']'.repeat(nested.length)
  const form = Math.floor(index / 128) % 5
  const span = `${ticks}${inner}${ticks}`
  const bodies = [`${nested}${span}${closing}`, `${nested}$${span}${closing}`,
    `${nested}x\\]${span}${closing}`, `${nested}${ticks}x${closing}`, `${nested}${span}${closing}[`]
  const source = hosts[Math.floor(index / 7) % hosts.length]!(`::a[v${index} ${bodies[form]}]\n`)
  return { source, shouldOpen: form !== 4, roundtrip: form < 3 && index % 11 === 0 }
}

describe('C2-B-238: code span brackets in a leaf label', () => {
  it.each([
    ['CC-2727', '::kbd[`]`]\n', '<div class="ext-kbd"><code>]</code></div>'],
    ['CC-2728', '::a[`x[`]\n', '<div class="ext-a"><code>x[</code></div>'],
    ['CC-2729', '::m[$`a]`]\n', '<div class="ext-m"><span class="math inline" role="math">\\(a]\\)</span></div>'],
  ])('%s', (_case, source, html) => {
    expect(render(source)).toBe(html)
    const tree = parse(source, { positions: false })
    expect(tree.children[0]?.type).toBe('leaf_extension')
    expect(writeWithDiagnostics(tree)).toEqual({ source, diagnostics: [] })
  })

  it.each([
    ['::a[`a``]b`]\n', 'leaf_extension'],
    ['::a[``a`]b``]\n', 'leaf_extension'],
    ['::a[\\`x]\n', 'leaf_extension'],
    ['::a[`x] tail\n', 'paragraph'],
  ])('handles mixed run lengths and escaped or unclosed openers: %s', (source, type) => {
    expect(parse(source, { positions: false }).children[0]?.type).toBe(type)
  })

  it('keeps unmatched runs line-local across many leaf lines', () => {
    const tree = parse('::a[`x]\n'.repeat(1000), { positions: false })
    expect(tree.children).toHaveLength(1000)
    expect(tree.children.every((node) => node.type === 'leaf_extension')).toBe(true)
  })

  it.each([
    '[^n]: ::a[`]`]\n',
    ':: term\n: ::a[`]`]\n',
    '{.wide}\n::a[`]`]\n',
  ])('recognizes the same code span in other leaf hosts: %s', (source) => {
    expect(JSON.stringify(parse(source, { positions: false }).children)).toContain('"type":"leaf_extension"')
  })

  it('checks 1,000 sibling labels with matched and unmatched runs, nesting, escapes, and containers', () => {
    for (let index = 0; index < 1000; index++) {
      const { source, shouldOpen, roundtrip } = variant(index)
      const tree = parse(source, { positions: false })
      const hasLeaf = JSON.stringify(tree.children).includes('"type":"leaf_extension"')
      expect(hasLeaf, source).toBe(shouldOpen)
      if (roundtrip) {
        const output = writeWithDiagnostics(tree)
        expect(output.diagnostics, source).toEqual([])
        expect(parse(output.source, { positions: false }).children).toEqual(tree.children)
      }
    }
  })
})
