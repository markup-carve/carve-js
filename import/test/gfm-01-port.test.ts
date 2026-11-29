import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

describe('ruled 0.1 GFM import carryover', () => {
  // carve-rs 0.1.14: src/markdown_import/markdown_native_destination_tests.rs and its 128-row fixture.
  it('recovers unmatched destination openers before titles for links and images (carve#7054)', () => {
    for (const marker of ['', '!']) {
      const result = importDocument(`${marker}[a](/x( "t")`, { from: 'gfm' })
      const html = render(result.document)
      expect(html).toContain(marker ? 'src="/x("' : 'href="/x("')
      expect(html).toContain('title="t"')
    }
    expect(render(importDocument('[a](/x(( (t))', { from: 'gfm' }).document))
      .toContain('href="/x((" title="t"')
    expect(render(importDocument('[a\nb](/x( "t")', { from: 'gfm' }).document))
      .toContain('href="/x(" title="t"')
    expect(render(importDocument('[a\n\nb](/x( "t")', { from: 'gfm' }).document))
      .not.toContain('href="/x("')
    expect(importDocument('`[a](/x( "t")`', { from: 'gfm' }).source).toContain('`[a](/x( "t")`')
    expect(render(importDocument('> x\nlazy [a](<a\\\n> b>)', { from: 'gfm' }).document))
      .toContain('href="a%5C%0Ab"')
    expect(render(importDocument('> start\nlazy\nlazy [a](<x\\\n> y>)', { from: 'gfm' }).document))
      .toContain('href="x%5C%0Ay"')
    expect(render(importDocument('> start\n>\nlazy [a](<x\\\n> y>)', { from: 'gfm' }).document))
      .not.toContain('href="x%5C%0Ay"')
    expect(render(importDocument('[a]( <a\\\r\nb>)', { from: 'gfm' }).document))
      .toContain('href="a%5C%0D%0Ab"')
    expect(render(importDocument('[a](<x\\\ny>\n "t")', { from: 'gfm' }).document))
      .toContain('href="x%5C%0Ay" title="t"')
    expect(render(importDocument('[a](/x( "hello\n  world")', { from: 'gfm' }).document))
      .toContain('href="/x(" title="hello\nworld"')
    for (const input of ['[a](<x<y\\\nz>)', '[[b](c) a](<x\\\ny>)']) {
      const imported = importDocument(input, { from: 'gfm' })
      expect(imported.source).not.toContain('%5C%0A')
      expect(render(imported.document)).not.toContain('%5C%0A')
    }
    const mixedAngles = importDocument('[a](<x<y\\\nz>) [b](<q\\\nr>)', { from: 'gfm' })
    expect(render(mixedAngles.document)).toContain('href="q%5C%0Ar"')
    expect(render(mixedAngles.document)).not.toContain('x&lt;y%5C%0A')
    const autolinkTail = importDocument('[a <http://e.com/](x(> "t")', { from: 'gfm' })
    expect(render(autolinkTail.document)).toContain('href="http://e.com/%5D(x("')
    expect(render(autolinkTail.document)).not.toContain('%5C(')
    expect(render(importDocument('[a](<x[b](y\\\nz>)', { from: 'gfm' }).document))
      .toContain('href="x%5Bb%5D(y%5C%0Az"')
    expect(render(importDocument('  > [a](<x\\\n    > y>)', { from: 'gfm' }).document))
      .toContain('href="x%5C%0Ay"')
    expect(importDocument('[x] a](<b\\\nc>)', { from: 'gfm' }).source)
      .toBe('[x] a](<b\\\nc>)\n')
    const frontmatter = importDocument('---\ntitle: [a](/x( "t")\n---\n', { from: 'gfm' })
    expect(frontmatter.document.children[0]).toMatchObject({ type: 'frontmatter', value: 'title: [a](/x( "t")\n' })
    const angleFrontmatter = importDocument('---\ntitle: [a](<x\\\ny>)\n---\n', { from: 'gfm' })
    expect(angleFrontmatter.document.children[0]).toMatchObject({ type: 'frontmatter', value: 'title: [a](<x\\\ny>)\n' })
    expect(importDocument('$[a](/x( "t")$', { from: 'gfm', math: true }).document.children[0])
      .toMatchObject({ type: 'paragraph', children: [{ type: 'math', value: '[a](/x( "t")' }] })
  })

  // carve-php 0.1.18: tests/MarkdownImportDestinationDivergencesTest.php, provider A2.
  it('reports a construct assessment beside import losses (carve#7059)', () => {
    const result = importDocument('<https://e.com/a\\b>', { from: 'gfm' })
    expect(result.diagnostics.map(entry => [entry.code, entry.sourceLine, entry.fidelity, entry.severity, entry.confidence]))
      .toEqual([
        ['markdown-paragraph', 1, 'preserved', 'info', 'exact'],
        ['markdown-autolink', 1, 'normalized', 'info', 'exact'],
      ])
    const denied = importDocument('[x][r] [y][r]\n\n[r]: javascript:x', { from: 'gfm' })
    expect(denied.source).toBe('x y\n')
    expect(denied.diagnostics.filter(entry => entry.code === 'markdown-definition')).toEqual([
      expect.objectContaining({ sourceLine: 3, fidelity: 'dropped', severity: 'warning', confidence: 'exact' }),
    ])
    const withRecords = importDocument('[x][r] [y][r]\n\n[r]: javascript:x', { from: 'gfm', constructs: true })
    const fields = (entries: typeof denied.diagnostics): unknown[] => entries.map(entry =>
      [entry.code, entry.sourceLine, entry.fidelity, entry.severity, entry.confidence])
    expect(fields(withRecords.diagnostics)).toEqual(fields(denied.diagnostics))
    const escaped = importDocument('[x][r]\n\n[r]: jav&#97;script:x', { from: 'gfm' })
    expect(escaped.diagnostics.filter(entry => entry.code === 'markdown-definition')).toEqual([
      expect.objectContaining({ sourceLine: 3, fidelity: 'dropped', severity: 'warning', confidence: 'exact' }),
    ])
    const fieldLoss = importDocument('````;\n````\n', { from: 'gfm' })
    expect(fieldLoss.diagnostics.find(entry => entry.code === 'markdown-code-fenced'))
      .toMatchObject({ fidelity: 'degraded', severity: 'warning', confidence: 'inferred' })
    const loneCr = importDocument('first\r[a](<a\\\nb>)', { from: 'gfm' })
    expect(loneCr.diagnostics.find(entry => entry.code === 'markdown-link')).toMatchObject({ sourceLine: 2 })
    for (const constructs of [false, true]) {
      const nested = importDocument('![a *b*](x)', { from: 'gfm', constructs })
      expect(nested.diagnostics.find(entry => entry.code === 'markdown-emphasis'))
        .toMatchObject({ fidelity: 'degraded', severity: 'warning', confidence: 'inferred' })
      const blocks = importDocument('![a](x)\n\ntext', { from: 'gfm', constructs })
      expect(blocks.diagnostics.filter(entry => entry.code === 'markdown-paragraph').map(entry => entry.fidelity))
        .toEqual(['preserved', 'preserved'])
      const deniedImage = importDocument('![](data:x)', { from: 'gfm', constructs })
      expect(deniedImage.diagnostics.find(entry => entry.code === 'markdown-paragraph'))
        .toMatchObject({ fidelity: 'degraded', severity: 'warning', confidence: 'inferred' })
      const separateLoss = importDocument('![a](x)\n\n[b](javascript:x)', { from: 'gfm', constructs })
      expect(separateLoss.diagnostics.filter(entry => entry.code === 'markdown-paragraph').map(entry => entry.fidelity))
        .toEqual(['preserved', 'degraded'])
      const separateLinks = importDocument('[ok](https://e.com)\n\n[bad](javascript:x)', { from: 'gfm', constructs })
      expect(separateLinks.diagnostics.filter(entry => entry.code === 'markdown-link').map(entry => entry.fidelity))
        .toEqual(['preserved', 'degraded'])
      expect(separateLinks.diagnostics.filter(entry => entry.code === 'markdown-paragraph').map(entry => entry.fidelity))
        .toEqual(['preserved', 'degraded'])
      if (constructs) expect(separateLinks.constructs?.map(entry => entry.status))
        .toEqual(['preserved', 'unverified'])
    }
    for (const [input, link, emphasis] of [
      ['[a](/x( "t") *b*', { startOffset: 0, endOffset: 12 }, { startOffset: 13, endOffset: 16 }],
      ['first\r[a](<a\\\nb>) *c*', { startOffset: 6, endOffset: 17 }, { startOffset: 18, endOffset: 21 }],
    ] as const) {
      const recovered = importDocument(input, { from: 'gfm', constructs: true })
      expect(recovered.constructs?.find(entry => entry.construct === 'link')?.range).toEqual(link)
      expect(recovered.constructs?.find(entry => entry.construct === 'emphasis')?.range).toEqual(emphasis)
      expect(recovered.diagnostics.find(entry => entry.code === 'markdown-link')?.range).toEqual(link)
      expect(recovered.diagnostics.find(entry => entry.code === 'markdown-emphasis')?.range).toEqual(emphasis)
    }
    for (const [input, code] of [
      ['> [!NOTE]\n> text\n', 'markdown-block-quote'],
      [':::note\ntext\n:::\n', 'markdown-directive-container'],
    ] as const) {
      for (const constructs of [false, true]) {
        const result = importDocument(input, { from: 'gfm', constructs })
        expect(result.diagnostics.find(entry => entry.code === code))
          .toMatchObject({ fidelity: 'preserved', severity: 'info', confidence: 'exact' })
      }
    }
  })

  it('isolates URL losses from surviving direct, reference, autolink, and footnote constructs', () => {
    for (const constructs of [false, true]) {
      for (const input of [
        '[ok](https://e.com/ä)\n\n[bad](javascript:x)',
        '[ok](<a b>)\n\n[bad](javascript:x)',
        '[![badge](https://img)](https://ok)\n\n[bad](javascript:x)',
        '[ok][r]\n\n[r]: https://e.com\n\n[bad](javascript:x)',
        '[ok]()\n\n[bad](javascript:x)',
        '[&]: javascript:x\n\n[&amp;]: https://ok\n\n[&amp;][]\n\n[bad](javascript:x)',
      ]) {
        const linked = importDocument(input, { from: 'gfm', constructs })
        expect(linked.diagnostics.filter(entry => entry.code === 'markdown-link').map(entry => entry.fidelity))
          .toEqual(['preserved', 'degraded'])
      }
      const autolink = importDocument('<https://e.com>\n\n[bad](javascript:x)', { from: 'gfm', constructs })
      expect(autolink.diagnostics.find(entry => entry.code === 'markdown-autolink')?.fidelity).toBe('normalized')
      const footnote = importDocument('[^1]\n\n[^1]: Note\n\n[bad](javascript:x)', { from: 'gfm', constructs })
      expect(footnote.diagnostics.find(entry => entry.code === 'markdown-gfm-footnote-call')?.fidelity).toBe('preserved')
      const namedFootnote = importDocument('[^A]\n\n[^A]: Note\n\n[bad](javascript:x)', { from: 'gfm', constructs })
      expect(namedFootnote.diagnostics.find(entry => entry.code === 'markdown-gfm-footnote-call')?.fidelity)
        .toBe('preserved')
      const tableFootnote = importDocument('| T[^a\\|b] |\n|---|\n\n[^a|b]: Note\n\n[bad](javascript:x)',
        { from: 'gfm', constructs })
      expect(tableFootnote.diagnostics.find(entry => entry.code === 'markdown-gfm-footnote-call')?.fidelity)
        .toBe('preserved')
      const lostNested = importDocument('![[t](https://e.com)](i) <https://e.com>\n\n[bad](javascript:x)',
        { from: 'gfm', constructs })
      expect(lostNested.diagnostics.find(entry => entry.code === 'markdown-link')?.fidelity).toBe('degraded')
    }
  })

  it('maps recovered table-label constructs back to authored ranges', () => {
    const input = '| [t][a\\|b] *e* |\n|---|\n\n[a|b]: /u\n'
    const result = importDocument(input, { from: 'gfm', constructs: true })
    const link = result.diagnostics.find(entry => entry.code === 'markdown-link')
    const emphasis = result.diagnostics.find(entry => entry.code === 'markdown-emphasis')
    expect(link).toMatchObject({ fidelity: 'preserved', sourceLine: 1 })
    expect(link?.range).toEqual({ startOffset: 2, endOffset: 11 })
    expect(emphasis?.range).toEqual({ startOffset: 12, endOffset: 15 })
    const recovered = importDocument('| [t][a\\|b] |\n|---|\n\n[a|b]: /u\n\n[x](/x( "t")\n\n[y](/y)',
      { from: 'gfm', constructs: true })
    expect(recovered.constructs?.filter(entry => entry.node === 'link').map(entry => entry.status))
      .toEqual(['preserved', 'preserved', 'preserved'])
  })
})
