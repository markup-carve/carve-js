import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { importDocument as coreImport } from '../../public/import.ts'
import { importDocument as allImport } from '../../public/formats.ts'

const classes = { left: 'align-left', center: 'align-center', right: 'align-right' } as const
const imported = (html: string) => importDocument(html, { from: 'html', alignmentClasses: classes })

describe('C2-M-121: opt-in HTML alignment classes (carve#7609)', () => {
  it('maps the ticket reproduction and keeps the default unchanged', () => {
    const html = '<p style="text-align:right">x</p>'
    expect(imported(html).source).toBe('{.align-right}\nx\n')
    expect(importDocument(html, { from: 'html' }).source).toBe('{style=text-align:right}\nx\n')
  })

  it('offers the option through both public import entries', () => {
    const html = '<p style="text-align:right">x</p>'
    expect(coreImport(html, { from: 'html', alignmentClasses: classes }).source).toBe('{.align-right}\nx\n')
    expect(allImport(html, { from: 'html', alignmentClasses: classes }).source).toBe('{.align-right}\nx\n')
  })

  it('appends a mapped class after existing classes', () => {
    expect(imported('<h2 class="lead" align="center">x</h2>').source).toBe('{.lead .align-center}\n== x\n')
  })

  it('uses the effective important declaration and removes every text-align declaration', () => {
    expect(imported('<p style="text-align:right; color:red; text-align:left !important; text-align:center">x</p>').source)
      .toBe('{.align-left style=color:red}\nx\n')
  })

  it('uses ASCII whitespace only around important', () => {
    expect(imported('<p style="text-align:right!important\u00a0; text-align:left">x</p>').source)
      .toBe('{.align-left}\nx\n')
  })

  it('keeps an authored div type when the mapped class names a directive', () => {
    const result = importDocument('<div style="text-align:right"><p>x</p></div>', {
      from: 'html', alignmentClasses: { right: 'toc' },
    })
    expect(result.tree.children[0]?.type).toBe('div')
    expect(result.tree.children[0]?.attrs?.classes).toEqual(['toc'])
  })

  it('maps alignment on divs with line-block and leaf-extension carriers', () => {
    const line = imported('<div class="line-block" data-carve-line-block style="text-align:right"><p>x</p></div>')
    expect(line.tree.children[0]?.attrs?.classes).toEqual(['align-right'])
    expect(line.source).not.toContain('style=text-align:right')
    const leaf = imported('<div class="ext-a" style="text-align:right">x</div>')
    expect(leaf.tree.children[0]?.attrs?.classes).toEqual(['align-right'])
  })

  it('leaves a plain aside outside the div-only option', () => {
    const html = '<aside style="text-align: right;"><p>x</p></aside>'
    expect(imported(html).source).toBe(importDocument(html, { from: 'html' }).source)
  })

  it('does not map an align attribute overridden by an unsupported style value', () => {
    const html = '<p align="right" style="text-align:justify">x</p>'
    expect(imported(html).source).toBe(importDocument(html, { from: 'html' }).source)
  })

  it('keeps structural table-cell alignment', () => {
    const html = '<table><tr><td style="text-align:right">x</td></tr></table>'
    expect(imported(html).source).toBe('{aligns=right}\n| x |\n')
  })

  it('refuses invalid maps and other import formats', () => {
    const inherited: { right?: string } = {}
    Object.setPrototypeOf(inherited, { right: 'bad class' })
    expect(() => importDocument('<p>x</p>', { from: 'html', alignmentClasses: { right: 'two classes' } }))
      .toThrowError(/alignmentClasses/)
    expect(() => importDocument('x', { from: 'gfm', alignmentClasses: classes })).toThrowError(/HTML only/)
    expect(() => coreImport('<p align="right">x</p>', {
      from: 'html', alignmentClasses: inherited,
    })).toThrowError(/alignmentClasses/)
  })

  it('checks 1,020 variants of alignment, host, existing class, and content', () => {
    const tags = ['p', 'div', 'h1', 'h2', 'h3']
    const values = ['left', 'center', 'right'] as const
    for (let index = 0; index < 1020; index++) {
      const tag = tags[index % tags.length]!
      const value = values[Math.floor(index / 5) % values.length]!
      const useStyle = Math.floor(index / 15) % 2 === 1
      const existingClass = Math.floor(index / 30) % 2 === 1
      const shift = Math.floor(index / 60)
      const classAttr = existingClass ? ' class="lead"' : ''
      const alignAttr = useStyle ? ` style="text-align:${value}"` : ` align="${value}"`
      const html = `<${tag}${classAttr}${alignAttr}>x${shift}</${tag}>`
      const node = imported(html).tree.children[0]
      expect(node?.attrs?.classes).toEqual(existingClass ? ['lead', classes[value]] : [classes[value]])
    }
  })
})
