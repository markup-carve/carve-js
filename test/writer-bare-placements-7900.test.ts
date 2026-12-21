import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

// carve#7900 (ruling B): the bare round of C2-W-088 reaches every C2-W-125 placement and the C2-W-069 forms its own
// parse asks for, so these trees read back without the kind rescue, in the bytes carve-rs writes.
function imported(html: string): string {
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.filter((entry) => entry.channel === 'render-loss')).toEqual([])
  return result.source
}

describe('C2-W-088: the bare round reaches every C2-W-125 placement (carve#7900)', () => {
  it.each([
    ['<p><strong>a*/</strong> b*/</p>', '{*a*/*} b*/\n'],
    ['<p><strong>a*/</strong> b*/\n<strong>a*/</strong> b*/\n<strong>a*/</strong> b*/</p>', '{*a*/*} b*/\n'.repeat(3)],
    ['<p><em>a/.</em> b/.</p>', '{/a/./} b/.\n'],
    ['<p>{<strong>a*/</strong> b*<em>+\n{{*a*</em><strong>} b</strong>/+</p>', '\\{{*a*/*} b*/+\n{{*a*/*} b*/+\n'],
    ['<p><em><strong>mult&lt;/#h&gt;i\nline</strong></em>\nline*/</p>', '/*mult\\<\\/\\#h>i\nline*/\nline*/\n'],
    ['<p><em>_a_{t=“</em>”{.c} b*{t=c/}\n<em>_a_{t=“</em>”{.c} b*{t=c/}</p>', '/\\_a_\\{t=“/”{.c} b\\*{t=c/}\n'.repeat(2)],
  ])('writes %j as carve-rs does', (html, carve) => {
    expect(imported(html)).toBe(carve)
  })

  it('a plain brace inside a pair does not read on, so row one leaves it to the closer repair', () => {
    const source = '{{*x\\*} {{{x*} {{*x\\*} {{{x*}\n'
    const tree = parse(source)
    const result = writeWithDiagnostics(tree)
    expect(result.source).toBe(source)
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })

  it('keeps the bare form where the braced form cannot save a lost break', () => {
    const tree = parse('A /Note x./\n')
    const paragraph = tree.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('paragraph expected')
    const emphasis = paragraph.children[1]
    if (emphasis?.type !== 'emphasis') throw new Error('emphasis expected')
    emphasis.children = [{ type: 'text', value: 'Note' }, { type: 'soft_break' }, { type: 'soft_break' }, { type: 'text', value: 'x.' }]
    expect(writeWithDiagnostics(tree).source).toBe('A /Note\n\nx./\n')
  })
})

describe('C2-W-088: a group that reads back through its bare form round counts as repaired (carve#7900)', () => {
  it('reports the repair in the writer statistics', () => {
    const { stats } = writeTreeWithStats(parse('*[\\*\n}*}'), undefined)
    expect(stats.repaired).toBe(1)
    expect(stats.work).toHaveLength(1)
  })
})
