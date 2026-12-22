import { describe, expect, it } from 'vitest'
import { type BlockExtensionNode, parse, parseWithDiagnostics, render, renderWithDiagnostics, tabsExtensions } from '../src/index.ts'
import { detailsExtension, spoilerBlockExtension } from '../src/extensions/standard/details.ts'
import { parseTree, resolveTree } from '../src/api.ts'
import { resolve } from '../src/resolve.ts'

describe('carve-js#6179: citation-shaped shortcut images', () => {
  it('C2-I-101: leaves the image mark and brackets as text, even beside a matching definition', () => {
    expect(render('x ![@x]\n\n[@x]: /o\n')).toBe('<p>x ![<span class="mention"><strong>@x</strong></span>]</p>')
    expect(render('![@x] and [@x]\n\n[@x]: /o\n')).toBe(
      '<p>![<span class="mention"><strong>@x</strong></span>] and [<span class="mention"><strong>@x</strong></span>]</p>')
  })

  it('C2-I-074: keeps an explicit tail or label as an image', () => {
    expect(render('![@x](/o)')).toBe('<img src="/o" alt="@x">')
    expect(render('![@x][r]\n\n[r]: /o\n')).toBe('<img src="/o" alt="@x">')
  })
})

describe('carve-js#6212: references in extension views', () => {
  const definitions = '[r]: https://x.org\n\n'
  const title = '"See [docs][r]"'
  const forms = [
    `::: details ${title}\nx\n:::\n`,
    `::: spoiler ${title}\nx\n:::\n`,
    `> ::: details ${title}\n> x\n> :::\n`,
  ]
  const extensions = [detailsExtension, spoilerBlockExtension, ...tabsExtensions]

  it.each(forms)('C2-X-032: resolves only fallback references in %s', (form) => {
    const tree = parse(definitions + form, { extensions, positions: false })
    const extension = (form.startsWith('>') ? (tree.children[1] as { children: BlockExtensionNode[] }).children[0] : tree.children[1]) as BlockExtensionNode
    expect(extension.slots?.['title']?.find((node) => node.type === 'link')).not.toHaveProperty('href')
    const fallback = extension.fallback?.[0]
    expect(fallback?.type).toBe('paragraph')
    if (fallback?.type === 'paragraph') {
      expect(fallback.children[0]).toMatchObject({ type: 'strong', children: [
        { type: 'text', value: 'See ' }, { type: 'link', href: 'https://x.org' },
      ] })
    }
  })

  it('leaves the inactive fallback unresolved when a renderer is registered', () => {
    const parsed = parseTree(definitions + forms[0], { extensions, positions: false })
    resolve(parsed.document, 'keep-case', parsed.facts, {}, { 'carve.details': { version: '1' } })
    const extension = parsed.document.children[1] as BlockExtensionNode
    expect(extension.slots?.['title']?.find((node) => node.type === 'link')).toMatchObject({ href: 'https://x.org' })
    const fallback = extension.fallback?.[0]
    if (fallback?.type === 'paragraph' && fallback.children[0]?.type === 'strong') {
      expect(fallback.children[0].children[1]).toMatchObject({ type: 'link', key: 'r' })
      expect(fallback.children[0].children[1]).not.toHaveProperty('href')
    } else throw new Error('expected a strong fallback title')
  })

  it('C2-X-050: writes an unresolved fallback after a renderer failure', () => {
    const output = renderWithDiagnostics(definitions + forms[0], { extensions, renderers: {
      'carve.details': { version: '1', render: () => { throw new Error('failure') } },
    } })
    expect(output.html).toContain('[docs][r]')
    expect(output.diagnostics.map((entry) => entry.code)).toContain('extension-renderer-failed')
  })

  it('keeps profile filtering on a failed renderer fallback', () => {
    const source = '::: details\n```=html\n<b>x</b>\n```\n:::\n'
    const options = { extensions, profile: 'article' as const, rawHtml: true }
    const failed = renderWithDiagnostics(source, { ...options, renderers: {
      'carve.details': { version: '1', render: () => { throw new Error('failure') } },
    } })
    expect(failed.html).not.toContain('<b>x</b>')
    expect(failed.diagnostics.map((entry) => entry.code)).toContain('profile-construct-degraded')
  })

  it('keeps snippet roundtrip carriers on a failed renderer fallback', () => {
    const source = '{$s}: marked\n\n::: details\n{{ $s }}\n:::\n'
    const options = { extensions, roundtrip: true }
    const failed = renderWithDiagnostics(source, { ...options, renderers: {
      'carve.details': { version: '1', render: () => { throw new Error('failure') } },
    } })
    expect(failed.html).toContain('data-carve-snippet')
  })

  it('resolves a copied snippet in its definition scope only in the active view', () => {
    const source = '[r]: /outer\n\n{{ a }}\n\n::: details\n{{ $s }}\n:::\n'
    const includes = ({ path }: { path: string }) => path === 'a'
      ? { text: '[r]: /inner\n\n{$s}: [x][r]\n', id: path } : { error: 'not-found' as const }
    const parsed = parseTree(source, { extensions, includes, positions: false })
    const resolved = resolveTree(parsed, { extensions })
    const extension = resolved.document.children[2] as BlockExtensionNode
    expect(extension.slots?.['body']?.[0]).toMatchObject({ type: 'paragraph', children: [
      { type: 'link', key: 'r' },
    ] })
    const body = extension.slots?.['body']?.[0]
    if (body?.type === 'paragraph') expect(body.children[0]).not.toHaveProperty('href')
    expect(extension.fallback?.[0]).toMatchObject({ type: 'paragraph', children: [
      { type: 'link', href: '/inner' },
    ] })
  })

  it('does not report duplicate definitions in an inactive included slot', () => {
    const output = parseWithDiagnostics('::: details\n{{ a }}\n:::', { extensions,
      includes: ({ path }: { path: string }) => ({ id: path, text: '[r]: /one\n[r]: /two\n\n[x][r]\n' }),
      positions: false })
    expect(output.diagnostics.map((entry) => entry.code)).toEqual([])
  })
})
