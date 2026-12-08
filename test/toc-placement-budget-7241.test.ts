import { describe, expect, it } from 'vitest'
import { parse, render, renderWithDiagnostics, renderWithDocumentTransforms } from '../public/index.ts'
import { tocPlacement, tocRenderers } from '../public/extensions.ts'

const options = { extensions: [tocPlacement().extensions[0]!], renderers: tocRenderers }
const headings = Array.from({ length: 50 }, (_, i) => `# Heading number ${i} with length\n\n`).join('')
const nav = '<nav class="toc" aria-label="Table of contents">'
const emptyNav = `${nav}</nav>`

function source(k: number): string {
  return '::: toc\n:::\n\n'.repeat(k) + headings
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

describe('carve#7241: repeated TOC placements share one output budget', () => {
  it.each([1, 10, 1000, 100000])('%i placements stay linear and retain a named nav at every directive', (k) => {
    const input = source(k)
    const html = render(input, options)
    const full = count(html, '<li><a href="#Heading-number-0-with-length">')
    const empty = count(html, emptyNav)
    expect(count(html, nav)).toBe(k)
    expect(full + empty).toBe(k)
    if (k <= 10) expect(empty).toBe(0)
    else expect(empty).toBeGreaterThan(0)
    const control = render(source(1), options)
    const oneNav = control.slice(0, control.indexOf('</nav>') + '</nav>'.length)
    expect(full * Buffer.byteLength(oneNav)).toBeLessThanOrEqual(Math.max(1_000_000, 8 * Buffer.byteLength(input)))
    expect(Buffer.byteLength(html)).toBeLessThanOrEqual(1_000_000 + 16 * Buffer.byteLength(input))
  }, 30_000)

  it('bounds the self-contained fallback when no renderer is registered', () => {
    const input = source(1000)
    const html = render(input, { extensions: [tocPlacement().extensions[0]!] })
    expect(count(html, '<div class="toc">')).toBe(1000)
    expect(count(html, '<li><a href="#Heading-number-0-with-length">')).toBeGreaterThan(0)
    expect(Buffer.byteLength(html)).toBeLessThanOrEqual(1_000_000 + 16 * Buffer.byteLength(input))
  })

  it('uses the same budget in static mode', () => {
    const html = render(source(1000), { ...options, mode: 'static' })
    expect(count(html, emptyNav)).toBeGreaterThan(0)
    expect(count(html, nav)).toBe(1000)
  })

  it('keeps the silent 0.1 budget degradation', () => {
    const result = renderWithDiagnostics(source(1000), options)
    expect(count(result.html, emptyNav)).toBeGreaterThan(0)
    expect(result.diagnostics).toEqual([])
  })

  it('keeps the budget through a later transform that clones the view', () => {
    const input = source(1000)
    const direct = render(input, options)
    const copied = renderWithDocumentTransforms(input, [{ name: 'noop', transform: (view) => view }], options).html
    expect(copied).toBe(direct)
  })

  it('charges indentation in a deep list before writing repeated placements', () => {
    const deep = [1, 2, 3, 4, 5, 6].map((level) => `${'#'.repeat(level)} H\n\n`).join('') +
      '###### B\n\n'.repeat(1000)
    const input = '::: toc\n:::\n\n'.repeat(100) + deep
    const html = render(input, options)
    const one = render('::: toc\n:::\n\n' + deep, options)
    const nav = one.slice(0, one.indexOf('</nav>') + '</nav>'.length)
    const full = count(html, '<li><a href="#H">')
    expect(count(html, emptyNav)).toBeGreaterThan(0)
    expect(full * Buffer.byteLength(nav)).toBeLessThanOrEqual(Math.max(1_000_000, 8 * Buffer.byteLength(input)))
  })

  it('does not trust a supplied tree that inflates its source byte count', () => {
    const tree = parse(source(1000))
    tree.srcByteLength = 1_000_000_000
    const html = render(tree, options)
    expect(count(html, emptyNav)).toBeGreaterThan(0)
    expect(Buffer.byteLength(html)).toBeLessThanOrEqual(1_000_000 + 16 * Buffer.byteLength(JSON.stringify(tree)))
  })

  it('shares the budget across windows, nesting and sibling placements', () => {
    const input = '# A\n\n## B\n\n{depth=1}\n::: toc\n:::\n\n> ::: toc "Contents"\n> :::\n\n' +
      '{from=2 to=2}\n::: toc\n:::\n'
    const html = render(input, options)
    expect(count(html, '<nav class="toc"')).toBe(3)
    expect(count(html, '<a href="#A">A</a>')).toBe(2)
    expect(count(html, '<a href="#B">B</a>')).toBe(2)
  })

  it('transforms a nested placement before charging its enclosing placement', () => {
    const html = render('::: toc\n::: toc\n:::\n:::\n\n= A\n', options)
    expect(count(html, '<nav class="toc"')).toBe(2)
    expect(count(html, '<li><a href="#A">A</a></li>')).toBe(2)
    expect(html).not.toContain('<div class="toc">')
  })
})
