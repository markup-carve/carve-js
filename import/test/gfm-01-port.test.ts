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
    expect(importDocument('$[a](/x( "t")$', { from: 'gfm' }).document.children[0])
      .toMatchObject({ type: 'paragraph', children: [{ type: 'math', value: '[a](/x( "t")' }] })
  })

})
