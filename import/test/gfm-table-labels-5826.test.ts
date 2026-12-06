// Port of the 0.1.17 assertions in test/image-alt-escapes.test.ts and the quoted-HTML footnote case.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'
import { render } from '../../src/api.ts'

describe('GFM table reference keys (carve-js#5826)', () => {
  it('keeps an escaped definition label distinct from the decoded table label', () => {
    const source = '| [t][a\\|b] | c |\n|---|---|\n\n[a\\|b]: /u\n'
    const result = importDocument(source, { from: 'gfm' })
    expect(result.source).toBe("|= \\[t]\\[a\\|b] |= c |\n\n[a|b]: /u\n")
    expect(render(result.source)).toBe('<table>\n  <thead>\n'
      + '    <tr><th scope="col">[t][a|b]</th><th scope="col">c</th></tr>\n  </thead>\n</table>')
    expect(result.diagnostics.filter(entry => entry.channel === 'render-loss')).toEqual([])
  })

  it('matches a decoded table footnote label with its unescaped definition', () => {
    const source = '| T[^a\\|b] |\n|---|\n\n[^a|b]: N\n'
    const result = importDocument(source, { from: 'gfm' })
    expect(result.source).toBe('|= T[^a%7Cb] |\n\n[^a%7Cb]: N\n')
    expect(result.tree.children[1]).toMatchObject({ type: 'footnote', key: 'a%7Cb' })
    expect(result.diagnostics.filter(entry => entry.channel === 'render-loss')).toEqual([])
  })

  it('resolves an escaped-pipe footnote definition in a table cell (carve-js#6031)', () => {
    const source = '| [^a\\|b] |\n|---|\n\n[^a\\|b]: Note.\n'
    const result = importDocument(source, { from: 'gfm' })
    expect(result.source).toBe('|= [^a\\|b] |\n\n[^a\\|b]: Note.\n')
    expect(render(result.source)).toContain('role="doc-noteref"')
    expect(render(result.source)).toContain('<p>Note.<a')
  })

  it('resolves 1000 escaped-pipe table footnotes with distinct labels (carve-js#6031)', () => {
    for (let at = 0; at < 1000; at++) {
      const key = `a${at}\\|b`
      const source = `| T[^${key}] |\n|---|\n\n[^${key}]: Note.\n`
      expect(importDocument(source, { from: 'gfm' }).source).toBe(`|= T[^${key}] |\n\n[^${key}]: Note.\n`)
    }
  })

  it('resolves the escaped definition in body cells, quotes, lists and repeated calls', () => {
    const sources = [
      '| H |\n|---|\n| [^a\\|b] |\n\n[^a\\|b]: Note.\n',
      '> | [^a\\|b] |\n> |---|\n>\n> [^a\\|b]: Note.\n',
      '- | [^a\\|b] |\n  |---|\n\n[^a\\|b]: Note.\n',
      '| [^a\\|b] | [^a\\|b] |\n|---|---|\n\n[^a\\|b]: Note.\n',
    ]
    for (const source of sources) {
      const result = importDocument(source, { from: 'gfm' })
      expect(result.source).toContain('[^a\\|b]')
      expect(render(result.source)).toContain('role="doc-noteref"')
      expect(result.tree.children.at(-1)).toMatchObject({ type: 'footnote', key: 'a\\|b' })
    }
  })

  it('keeps an outside reference to the escaped definition active', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[x][a\\|b]\n\n[a\\|b]: /u\n'
    const result = importDocument(source, { from: 'gfm' })
    expect(result.source).toContain('|= \\[t]\\[a\\|b] |')
    expect(result.source).toContain("[x][a|b]")
  })

  it('uses one key for repeated table footnotes', () => {
    const source = '| T[^a\\|b] | T[^a\\|b] |\n|---|---|\n\n[^a|b]: N\n'
    const result = importDocument(source, { from: 'gfm' })
    expect(result.source).toContain('|= T[^a%7Cb] |= T[^a%7Cb] |')
    expect(result.source).toContain('[^a%7Cb]: N')
  })

  it('resolves an unescaped definition to a decoded table link label', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("|= [t](/u) |\n\n[a|b]: /u\n")
  })

  it('keeps a reference outside the table linked to the same definition', () => {
    const source = '| [t][a\\|b] |\n|---|\n\noutside[a][a|b]\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("|= [t](/u) |\n\noutside[a][a|b]\n\n[a|b]: /u\n")
  })

  it('keeps outside and table footnotes on the same key', () => {
    const source = '| T[^a\\|b] |\n|---|\n\noutside[^a|b]\n\n[^a|b]: Note\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe('|= T[^a%7Cb] |\n\noutside[^a%7Cb]\n\n[^a%7Cb]: Note\n')
  })

  it('does not take a definition from a fenced code block', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n```\n[a|b]: /wrong\n```\n\n[a|b]: /right\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/right) |\n\n```\n[a|b]: /wrong\n```\n\n[a|b]: /right\n")
  })

  it('leaves code spans in table cells literal', () => {
    const source = '| `[t][a\\|b]` |\n|---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("|= `[t][a|b]` |\n\n[a|b]: /u\n")
  })

  it('matches definition labels without ASCII case sensitivity', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[A|B]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("|= [t](/u) |\n\n[A|B]: /u\n")
  })

  it('resolves a footnote in a one-column table with no header pipe', () => {
    const source = 'H\n|---|\n| T[^a\\|b] |\n\n[^a|b]: N\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe('|= H |\n| T[^a%7Cb] |\n\n[^a%7Cb]: N\n')
  })

  it('resolves a definition inside the same block quote as a table', () => {
    const source = '> | [x][a\\|b] |\n> |---|\n>\n> [a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("> |= [x](/u) |\n\n[a|b]: /u\n")
  })

  it('does not rewrite references in a raw HTML block', () => {
    const source = '| [x][a\\|b] |\n|---|\n\n<div>[y][a|b]</div>\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [x](/u) |\n\n```=html\n<div>[y][a|b]</div>\n```\n\n[a|b]: /u\n")
  })

  it('does not rewrite references inside a multiline code span', () => {
    const source = '| [x][a\\|b] |\n|---|\n\n`first\n[y][a|b]\nlast`\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [x](/u) |\n\n`first [y][a|b] last`\n\n[a|b]: /u\n")
  })

  it('does not treat a mismatched delimiter as a table', () => {
    const source = '| [t][a\\|b] | c |\n|---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).not.toContain('(/u)')
  })

  it('keeps shortcut and collapsed link text when a definition is keyed', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[a|b] [a|b][]\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/u) |\n\n[a|b] [a|b][]\n\n[a|b]: /u\n")
  })

  it('leaves a reference-shaped inline HTML attribute unchanged', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n<span title="[x][a|b]">ok</span>\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/u) |\n\n`<span title=\"[x][a|b]\">`{=html}ok`</span>`{=html}\n\n[a|b]: /u\n")
  })

  it('does not turn an inline link into a reference link', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[a|b](/other)\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("|= [t](/u) |\n\n[a|b](/other)\n\n[a|b]: /u\n")
  })

  it('ignores a raw HTML opener inside a fenced code block', () => {
    const source = '```\n<div>\n```\n\n| [t][a\\|b] |\n|---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toContain('|= [t](/u) |')
  })

  it('does not rewrite a pipe that splits two table cells', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n| left | right |\n|---|---|\n| [a|b] | c |\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).not.toContain('carvepipe')
  })

  it('does not rewrite a label-shaped segment of a link destination', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[x](/path/[a|b])\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe('|= [t](/u) |\n\n[x](/path/[a|b])\n\n[a|b]: /u\n')
  })

  it('does not turn escaped reference text into a link', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n\\[a|b]\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("|= [t](/u) |\n\n\\[a|b]\n\n[a|b]: /u\n")
  })

  it('does not rewrite reference text inside an inline HTML comment', () => {
    const source = '| [t][a\\|b] |\n|---|\n\nBefore <!-- [a|b] --> after\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/u) |\n\nBefore `<!-- [a|b] -->`{=html} after\n\n[a|b]: /u\n")
  })

  it('does not take a definition from indented code inside a quote', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n>     [a|b]: /wrong\n\n[a|b]: /right\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/right) |\n\n> ```\n> [a|b]: /wrong\n> ```\n\n[a|b]: /right\n")
  })

  it('does not rewrite text in a custom raw HTML block', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n<custom>\n[a|b]\n</custom>\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/u) |\n\n```=html\n<custom>\n[a|b]\n</custom>\n```\n\n[a|b]: /u\n")
  })

  it('keeps a shortcut reference in a definition-shaped continuation of a paragraph', () => {
    const source = '| [t][a\\|b] |\n|---|\n\nparagraph\n[a|b]: /fake\n\n[a|b]: /real\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/real) |\n\nparagraph\n[a|b]: /fake\n\n[a|b]: /real\n")
  })

  it('updates a reference in a footnote body without changing its label', () => {
    const source = '| [t][a\\|b] |\n|---|\n\n[^n]: [a|b]\n\nuse[^n]\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/u) |\n\nuse[^n]\n\n[^n]: [a|b]\n\n[a|b]: /u\n")
  })

  it('resolves a table reference in a list item', () => {
    const source = '- | [x][a\\|b] |\n  |---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe("- |= [x](/u) |\n\n[a|b]: /u\n")
  })

  it('does not combine a paragraph with a delimiter in a different quote', () => {
    const source = '| [x][a\\|b] |\n> |---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).not.toContain('(/u)')
  })

  it('stops table rows before a list with a reference label', () => {
    const source = '| [t][a\\|b] |\n|---|\n- [a|b]\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe("|= [t](/u) |\n\n- [a|b]\n\n[a|b]: /u\n")
  })

  it('does not treat a heading as a table header', () => {
    const source = '# [x][a\\|b] | c\n|---|---|\n\n[a|b]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).not.toContain('(/u)')
  })
})
