import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'
import { withSnippetLimits } from '../../src/harness-limits.ts'

describe('0.1 import carryover', () => {
  // Port of tests/MarkdownImportFixedPointTest.php::testImportUsesWriterSpellings in PHP 0.1.18 (carve#7065).
  it('retains GFM abbreviation definitions and authored abbr elements', () => {
    const first = importDocument('*[HTML]: Hyper Text Markup Language\n\n<abbr title="Custom">HTML</abbr>\n', { from: 'gfm' })
    expect(first.source).toBe('*[HTML]: Hyper Text Markup Language\n\n[HTML]{abbr=Custom}\n')
    expect(render(first.document)).toBe('<p><abbr title="Custom">HTML</abbr></p>')
    expect(first.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
    const last = importDocument('*[A]: a\n\n*[A]: b\n\n<abbr title="b">A</abbr> here.\n', { from: 'gfm' })
    expect(last.source).toBe('*[A]: a\n\n*[A]: b\n\n[A]{abbr=b} here.\n')
    expect(render(last.document)).toBe('<p><abbr title="b">A</abbr> here.</p>')
    expect(last.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
  })

  it('resolves ordinary terms and leaves escaped definition markers literal', () => {
    const ordinary = importDocument('*[A]: alpha\n\nA here.\n', { from: 'gfm' })
    expect(ordinary.source).toBe('*[A]: alpha\n\nA here.\n')
    expect(render(ordinary.document)).toBe('<p><abbr title="alpha">A</abbr> here.</p>')
    expect(ordinary.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
    const escaped = importDocument('\\*[A]: alpha\n', { from: 'gfm' })
    expect(escaped.source).toBe('\\*[A]: alpha\n')
    expect(render(escaped.document)).toBe('<p>*[A]: alpha</p>')
    for (const input of ['\\*[A]: alpha\n\n*[A]: alpha\n', '*[A]: alpha\n\n\\*[A]: alpha\n']) {
      const result = importDocument(input, { from: 'gfm' })
      expect(result.document.children.map(node => node.type)).toEqual(input.startsWith('\\')
        ? ['paragraph', 'abbreviation_def'] : ['abbreviation_def', 'paragraph'])
    }
    const adjacent = importDocument('\\*[A]: a\n*[B]: b\n\nA B\n', { from: 'gfm' })
    expect(adjacent.source).toBe('\\*[A]: a\n\n*[B]: b\n\nA B\n')
  })

  it('restores consecutive authored definitions from one GFM paragraph', () => {
    const result = importDocument('*[A]: alpha\n*[B]: beta\n\nA B\n', { from: 'gfm' })
    expect(result.source).toBe('*[A]: alpha\n\n*[B]: beta\n\nA B\n')
    expect(render(result.document)).toBe('<p><abbr title="alpha">A</abbr> <abbr title="beta">B</abbr></p>')
    expect(result.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
  })

  it('separates definitions from formatted and preceding paragraph lines', () => {
    expect(importDocument('*[A]: alpha\n**bold**\n', { from: 'gfm' }).source)
      .toBe('*[A]: alpha\n\n*bold*\n')
    expect(importDocument('hello\n*[A]: alpha\n', { from: 'gfm' }).source)
      .toBe('hello\n\n*[A]: alpha\n')
    const mixed = importDocument('hello\n*[A]: alpha\nA here.\n', { from: 'gfm' })
    expect(mixed.source).toBe('hello\nA here.\n\n*[A]: alpha\n')
    expect(render(mixed.document)).toBe('<p>hello\n<abbr title="alpha">A</abbr> here.</p>')
  })

  it('keeps nested and root definitions in source order', () => {
    const input = '> *[A]: first\n> A in quote.\n\n*[A]: second\n\nA outside.\n'
    const result = importDocument(input, { from: 'gfm' })
    expect(result.source).toBe('> A in quote.\n\n*[A]: first\n\n*[A]: second\n\nA outside.\n')
    expect(render(result.document))
      .toBe('<blockquote><p><abbr title="first">A</abbr> in quote.</p></blockquote>\n' +
        '<p><abbr title="first">A</abbr> outside.</p>')
  })

  it('decodes GFM character references in an abbreviation expansion', () => {
    const result = importDocument('*[A]: alpha &amp; beta\n\nA\n', { from: 'gfm' })
    expect(result.source).toBe('*[A]: alpha & beta\n\nA\n')
    expect(render(result.document)).toBe('<p><abbr title="alpha &amp; beta">A</abbr></p>')
  })

  it('retains escaped expansion punctuation and only accepts grammar-valid definitions', () => {
    const escaped = importDocument('*[A]: a\\*b\n\nA\n', { from: 'gfm' })
    expect(escaped.source).toBe('*[A]: a\\*b\n\nA\n')
    expect(render(escaped.document)).toBe('<p><abbr title="a\\*b">A</abbr></p>')
    expect(escaped.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
    const invalid = importDocument('*[A-1]: alpha\n\nA-1\n', { from: 'gfm' })
    expect(invalid.source).toBe('*[A-1]: alpha\n\nA-1\n')
    expect(invalid.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
  })

  it('pairs an authored abbr whose quoted attribute contains a greater-than sign', () => {
    const result = importDocument('<abbr title="a>b">X</abbr>\n', { from: 'gfm' })
    expect(result.source).toBe('[X]{abbr=a>b}\n')
    expect(render(result.document)).toBe('<p><abbr title="a&gt;b">X</abbr></p>')
    expect(result.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
  })

  it('restores definitions whose expansions contain GFM emphasis or HTML formatting', () => {
    const emphasis = importDocument('*[A]: *alpha*\n\nA\n', { from: 'gfm' })
    expect(emphasis.source).toBe('*[A]: /alpha/\n\nA\n')
    expect(render(emphasis.document)).toBe('<p><abbr title="/alpha/">A</abbr></p>')
    const html = importDocument('*[A]: <b>alpha</b>\n\nA\n', { from: 'gfm' })
    expect(html.source).toBe('*[A]: *alpha*\n\nA\n')
    expect(render(html.document)).toBe('<p><abbr title="*alpha*">A</abbr></p>')
    const following = importDocument('*[A]: *alpha*\n\n*[B]: beta\n\nB\n', { from: 'gfm' })
    expect(following.source).toBe('*[A]: /alpha/\n\n*[B]: beta\n\nB\n')
  })

  it('keeps authored GFM strong inside an apparent definition literal as 0.1 did', () => {
    const result = importDocument('*[A]: **alpha**\n\nA\n', { from: 'gfm' })
    expect(result.source).toBe('\\*[A]: *alpha*\n\nA\n')
    expect(render(result.document)).toBe('<p>*[A]: <strong>alpha</strong></p>\n<p>A</p>')
  })

  it('keeps rejected HTML in a formatted expansion as 0.1 raw HTML', () => {
    const result = importDocument('*[A]: <a href="javascript:alert(1)">alpha</a>\n\nA\n', { from: 'gfm' })
    expect(result.source).toBe('*[A]: `<a href="javascript:alert(1)">`{=html}alpha`</a>`{=html}\n\nA\n')
    expect(result.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
  })

  it('reports paired authored abbr tags as one preserved semantic construct', () => {
    const result = importDocument('<abbr title="x">X</abbr>\n', { from: 'gfm', constructs: true })
    expect(result.constructs).toEqual([{ construct: 'htmlText', node: 'span', status: 'preserved',
      range: { startOffset: 0, endOffset: 24 } }])
  })

  it('keeps definition source offsets beside a rewritten escaped-pipe table label', () => {
    const input = '| [t][a\\|b] |\n|---|\n\n[a|b]: /u\n\n*[A]: alpha\n\nA\n'
    for (const constructs of [false, true]) {
      const result = importDocument(input, { from: 'gfm', constructs })
      expect(result.source).toBe('|= [t](/u) |\n\n*[A]: alpha\n\nA\n\n[a|b]: /u\n')
      expect(render(result.document)).toContain('<abbr title="alpha">A</abbr>')
    }
  })

  it.each([
    ['> *[A]: alpha\n> A here.\n', '> A here.\n\n*[A]: alpha\n'],
    ['- *[A]: alpha\n  A here.\n', '- A here.\n\n*[A]: alpha\n'],
    ['> > *[A]: alpha\n> > A here.\n', '> > A here.\n\n*[A]: alpha\n'],
    ['- > *[A]: alpha\n  > A here.\n', '- > A here.\n\n*[A]: alpha\n'],
  ])('lifts a nested GFM definition as the 0.1 importer did', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })

  it('keeps unmatched abbr tags on the raw HTML path', () => {
    expect(importDocument('foo </abbr> bar\n', { from: 'gfm' }).source)
      .toBe('foo `<\/abbr>`{=html} bar\n')
    expect(importDocument('foo <abbr title="x"> bar\n', { from: 'gfm' }).source)
      .toContain('`<abbr title="x">`{=html}')
  })

  it('keeps unrelated multiline link titles when abbreviations resolve', () => {
    const result = importDocument("*[A]: a\n\n[foo]: /url '\ntitle\nline1\n'\n\nA here [foo]\n", { from: 'gfm' })
    const paragraph = result.document.children.find(node => node.type === 'paragraph')
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type !== 'paragraph') return
    expect(paragraph.children[0]?.type).toBe('abbreviation')
    const link = paragraph.children.find(node => node.type === 'link')
    expect(link?.type === 'link' ? link.tooltip : undefined).toBe(' title line1 ')
    // C2-B-083, carve-js#5899: the definition title spans lines, so the reference is an inline link with a folded title.
    expect(result.diagnostics.map(entry => entry.code)).toContain('import-whitespace-normalized')
    expect(result.diagnostics.map(entry => entry.code)).not.toContain('structure-unspellable')
  })

  it('keeps the existing derived-text limit while resolving before the first write', () => {
    const result = withSnippetLimits({ derivedTextBytes: 6 }, () =>
      importDocument('*[A]: alpha\n\nA A A\n', { from: 'gfm' }))
    const paragraph = result.document.children.find(node => node.type === 'paragraph')
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type !== 'paragraph') return
    expect(paragraph.children.filter(node => node.type === 'abbreviation').map(node =>
      node.type === 'abbreviation' ? node.expansion : undefined)).toEqual(['alpha', undefined, undefined])
  })

  it('uses the final source budget when it exceeds the fixed minimum', () => {
    const expansion = 'x'.repeat(125_000)
    const input = `*[A]: ${expansion}\n\n${'A '.repeat(9)}\n\n${'z'.repeat(20_000)}\n`
    const result = importDocument(input, { from: 'gfm' })
    const paragraph = result.document.children.find(node => node.type === 'paragraph')
    expect(paragraph?.type).toBe('paragraph')
    if (paragraph?.type !== 'paragraph') return
    expect(paragraph.children.filter(node => node.type === 'abbreviation').map(node =>
      node.type === 'abbreviation' ? node.expansion : undefined)).toEqual(Array(9).fill(expansion))
  })

  it('scans unmatched authored abbr tags once', () => {
    const input = `${'<abbr title="x"> '.repeat(1200)}end\n`
    const result = importDocument(input, { from: 'gfm' })
    expect(result.source).toContain('`<abbr title="x">`{=html}')
    expect(result.source).toContain('end')
  })

  it('checks 500 varied labels, expansions and neighboring text for abbreviation carryover', () => {
    for (let i = 0; i < 500; i++) {
      const label = `Term${i}`
      const expansion = `Expansion ${i}`
      const title = `Title ${i}`
      const before = i % 2 === 0 ? 'Before\n\n' : ''
      const input = `${before}*[${label}]: ${expansion}\n\n<abbr title="${title}">${label}</abbr>\n`
      const result = importDocument(input, { from: 'gfm' })
      expect(result.source).toBe(`${before}*[${label}]: ${expansion}\n\n[${label}]{abbr="${title}"}\n`)
      expect(render(result.document)).toContain(`<abbr title="${title}">${label}</abbr>`)
    }
  })

})
