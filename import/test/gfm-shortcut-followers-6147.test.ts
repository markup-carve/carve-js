import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve-js#6147: shortcut before an invalid second label', () => {
  it('keeps the shortcut link and the following literal brackets', () => {
    expect(importDocument('[PR #12][[x] y]\n\n[PR #12]: /u\n', { from: 'gfm' }).source)
      .toBe('[PR #12]\\[[x] y]\n\n[PR #12]: /u\n')
  })

  it('keeps a valid following link and destinations intact', () => {
    expect(importDocument('[foo][[x] y](url)\n', { from: 'gfm' }).source)
      .toBe('\\[foo][\\[x\\] y](url)\n')
    expect(importDocument('[foo][[x] y](url)\n', { from: 'gfm' }).tree.children[0])
      .toMatchObject({ type: 'paragraph', children: [{ type: 'text', value: '[foo]' }, { type: 'link', href: 'url' }] })
    expect(importDocument('[a](<https://ex.org/[x][[y]>)\n', { from: 'gfm' }).tree.children[0])
      .toMatchObject({ type: 'paragraph', children: [{ type: 'link', href: 'https://ex.org/[x][[y]' }] })
  })

  it('keeps table reference forms when a shortcut follows', () => {
    const source = '[a|b]: /u\n\n| [a\\|b] |\n|---|\n\n[a|b] [a|b][]\n\n[PR #12][[x] y]\n\n[PR #12]: /v\n'
    const result = importDocument(source, { from: 'gfm' }).source
    expect(result).toContain('[a|b] [a|b][]')
    expect(result).toContain('[PR #12]\\[[x] y]')
  })

  it('keeps reference forms in source order', () => {
    expect(importDocument('[foo][[x] y] [foo][]\n\n[foo]: /u\n', { from: 'gfm' }).source)
      .toBe('[foo]\\[[x] y] [foo][]\n\n[foo]: /u\n')
  })

  it('leaves frontmatter, math, and code spans unchanged', () => {
    const source = '---\ntitle: "[foo][[x] y]"\n---\n\n`[foo][[x] y]`\n\n[foo]: /u\n'
    expect(importDocument(source, { from: 'gfm' }).source).toContain('title: "[foo][[x] y]"')
    expect(importDocument(source, { from: 'gfm' }).source).toContain('`[foo][[x] y]`')
  })

  it('keeps literal URLs and an outer link intact', () => {
    const url = 'https://ex.org/[foo][[x]y]\n\n[foo]: /u\n'
    expect(importDocument(url, { from: 'gfm' }).source)
      .toBe('[https://ex.org/\\[foo\\]\\[[x]y\\]](https://ex.org/%5Bfoo%5D%5B%5Bx%5Dy%5D)\n\n[foo]: /u\n')
    const outer = '[outer [foo][[x] y]](/v)\n\n[foo]: /u\n'
    expect(importDocument(outer, { from: 'gfm' }).tree.children[0])
      .toMatchObject({ type: 'paragraph', children: [{ type: 'link', href: '/v' }] })
  })

  it('keeps a recovered image in shortcut form', () => {
    expect(importDocument('![foo][[x] y]\n\n[foo]: /u\n', { from: 'gfm' }).source)
      .toBe('![foo]\\[[x] y]\n\n[foo]: /u\n')
  })

  it('finds the opener when the label contains an escaped bracket', () => {
    const result = importDocument('[foo\\[bar][[x] y]\n\n[foo\\[bar]: /u\n', { from: 'gfm' })
    expect(result.tree.children[0]).toMatchObject({ type: 'paragraph', children: [
      { type: 'link', href: '/u' }, { type: 'text', value: '[[x] y]' },
    ] })
  })

  it('accepts a shortcut label across a line break', () => {
    const result = importDocument('[foo\nbar][[x] y]\n\n[foo bar]: /u\n', { from: 'gfm' })
    expect(result.tree.children[0]).toMatchObject({ type: 'paragraph', children: [
      { type: 'link', href: '/u' }, { type: 'text', value: '[[x] y]' },
    ] })
  })

  it('keeps a valid image with bracket text in its alt', () => {
    const result = importDocument('![a [foo][[x] y]](/v)\n\n[foo]: /u\n', { from: 'gfm' })
    expect(result.tree.children[0]).toMatchObject({ type: 'paragraph', children: [
      { type: 'image', src: '/v', alt: 'a [foo][[x] y]' },
    ] })
  })

  it('does not rewrite a definition title', () => {
    const result = importDocument('[foo]: /u "[foo][[x] y]"\n\n[foo]\n', { from: 'gfm' })
    expect(result.tree.children[0]).toMatchObject({ type: 'paragraph', children: [
      { type: 'link', href: '/u', tooltip: '[foo][[x] y]' },
    ] })
  })
})
