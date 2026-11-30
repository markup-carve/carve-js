import { describe, expect, it } from 'vitest'
import { parse } from '../../src/index.ts'
import { importDocument, type ImportOptions } from '../src/index.ts'

const options = (from: 'markdown' | 'gfm' | 'html'): ImportOptions => from === 'html' ? { from } : { from, math: true }

// Expected of carve#7183: a math block is one display math line (C2-B-198), so only a single-line formula gets the role.
describe('carve#7183: display math with a line break stays an ordinary paragraph', () => {
  const inputs = [
    ['gfm', '$$a\nb$$\n'],
    ['markdown', '$$a\nb$$\n'],
    ['gfm', '$$\na\nb\n$$\n'],
    ['html', '<p><span class="math display">\\[a\nb\\]</span></p>'],
    ['html', '<span class="math display">\\[a\nb\\]</span>'],
  ] as const

  it.each(inputs)('%s %j imports without a loss', (from, input) => {
    const result = importDocument(input, options(from))
    expect(result.source).toBe('$$`a\nb`\n')
    expect(result.diagnostics.filter(d => d.channel === 'render-loss')).toEqual([])
    const paragraph = result.document.children[0]
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type === 'paragraph') expect(paragraph.role).toBeUndefined()
    const back = parse(result.source).children[0]
    expect(back).toMatchObject({ type: 'paragraph', children: [{ type: 'math', display: true, value: 'a\nb' }] })
    expect(back).not.toHaveProperty('role')
  })

  it.each(['gfm', 'markdown', 'html'] as const)('%s keeps the role on a single-line formula', from => {
    const input = from === 'html' ? '<p><span class="math display">\\[a+b\\]</span></p>' : '$$a+b$$\n'
    const paragraph = importDocument(input, options(from)).document.children[0]
    expect(paragraph).toMatchObject({ type: 'paragraph', role: 'math' })
  })
})
