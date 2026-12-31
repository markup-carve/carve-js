import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('a Markdown file reads the same with a byte-order mark', () => {
  it.each(['- [x] done\n- [ ] open\n', '> [!NOTE]\n> b\n', 'Go to <https://e.com/a> now.\n', 'a <b>c</b>\n', '# h\n\ntext\n',
    '*[HTML]: Hyper Text\n\nHTML\n', '~~~js {1}\nx\n~~~\n', '```js{1}\nx\n```\n', '```js title\nx\n```\n',
    '| a |\n|---|\n| ß | https://e.org/a\\|b |\n', '---\ntitle: x\n---\n\ntext\n'])('%j', input => {
    for (const from of ['gfm', 'markdown'] as const) {
      const plain = importDocument(input, { from, constructs: true })
      const marked = importDocument(`\uFEFF${input}`, { from, constructs: true })
      const moved = <T extends { range?: { startOffset: number, endOffset: number } }>(entries: readonly T[] | undefined) =>
        entries?.map(entry => entry.range === undefined ? entry
          : { ...entry, range: { startOffset: entry.range.startOffset + 3, endOffset: entry.range.endOffset + 3 } })
      expect(marked.source).toBe(plain.source)
      expect(marked.tree).toEqual(plain.tree)
      expect(marked.diagnostics).toEqual(moved(plain.diagnostics))
      expect(marked.constructs).toEqual(moved(plain.constructs))
    }
  })

  it('keeps a second mark as text', () => {
    expect(importDocument('\uFEFF\uFEFF# h\n', { from: 'gfm' }).tree.children).toMatchObject([
      { type: 'paragraph', children: [{ type: 'text', value: '\uFEFF# h' }] }])
  })
})
