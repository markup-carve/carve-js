import { describe, expect, it } from 'vitest'
import { CarveOptionError, render } from '../public/index.ts'
import { importDocument } from '../public/formats.ts'

describe('shared BBCode import (C2-T-076 to C2-T-079)', () => {
  it('keeps stray closers and unclosed known openers visible', () => {
    const result = importDocument('[/b] [b]x', { from: 'bbcode' })
    const paragraph = result.tree.children[0]
    expect(paragraph?.type).toBe('paragraph')
    expect(result.source).toContain('[\\/b]')
    expect(result.source).toContain('[b]x')
    expect(render(result.source)).toBe(render(result.tree))
    expect(importDocument('a[/foo]b', { from: 'bbcode' }).source).toBe('a[\\/foo]b\n')
    expect(importDocument('[foo]x[/foo]', { from: 'bbcode' }).source).toBe('x\n')
  })

  it('reports discarded style and unsupported quote fields with input ranges', () => {
    const styled = importDocument('[size=2]x[/size] [color=red]y[/color] [font=serif]z[/font]', { from: 'bbcode' })
    const losses = styled.diagnostics.filter(entry => entry.code === 'import-attribute-dropped')
    expect(losses.map(entry => entry.foreignType)).toEqual(['bbcode:size', 'bbcode:color', 'bbcode:font'])
    expect(losses.every(entry => entry.range !== undefined)).toBe(true)

    const quote = importDocument('[quote=name=Alice extra=lost]x[/quote]', { from: 'bbcode' })
    expect(quote.diagnostics.some(entry => entry.code === 'import-attribute-dropped'
      && entry.foreignType === 'bbcode:quote' && entry.range !== undefined)).toBe(true)
    const crlf = importDocument('a\r\n[size=2]x[/size]', { from: 'bbcode' })
    expect(crlf.diagnostics.find(entry => entry.foreignType === 'bbcode:size')?.range?.startOffset).toBe(3)
  })

  it('keeps protected marks literal and refuses HTML-only options', () => {
    const protectedText = importDocument('[code=js][b]x[/b][/code]', { from: 'bbcode' })
    expect(protectedText.source).toContain('[b]x[/b]')
    expect(() => importDocument('x', { from: 'bbcode', rawHtml: false })).toThrow(CarveOptionError)
    expect(() => importDocument('x', { from: 'bbcode', listTable: false })).toThrow(CarveOptionError)
  })
})
