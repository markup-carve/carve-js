// carve-js#7006: an option that BBCode does not read (C2-T-005), and a heading text in a warning (C2-N-048).
import { describe, expect, it } from 'vitest'
import { importDocument as importRoot, renderWithDiagnostics } from '../public/index.ts'
import { importDocument } from '../public/formats.ts'
import { virtualResolver } from './support/includes.ts'

describe('labels on a BBCode import', () => {
  it.each([['root', importRoot], ['import', importDocument]] as const)('the %s entry refuses them', (_, run) => {
    for (const labels of [{ footnoteBacklink: 'Back' }, {}]) {
      expect(() => run('[b]hi[/b]', { from: 'bbcode', labels })).toThrow(
        expect.objectContaining({ name: 'CarveOptionError', option: 'labels', reason: 'unread-option' }) as Error)
    }
    expect(run('[b]hi[/b]', { from: 'bbcode', labels: undefined } as never).source).toBe('*hi*\n')
    expect(run('<p>hi</p>', { from: 'html', labels: { footnoteBacklink: 'Back' } }).source).toBe('hi\n')
  })
})

describe('the heading that include-heading-clamp names', () => {
  it.each(['Total $&', '$$ $1', 'a ${level} b', 'a ${text} b'])('%s', (text) => {
    const includes = { resolver: virtualResolver({ 'part.crv': `====== ${text.replaceAll('$', '\\$')}\n` }) }
    const found = renderWithDiagnostics('{{ part.crv @shift:1 }}\n', { includes }).diagnostics
      .filter(({ code }) => code === 'include-heading-clamp')
    expect(found).toHaveLength(1)
    expect(found[0]!.message).toContain(text)
    expect(found[0]!.message).toMatch(/\b6\b/u)
  })

  it('reads the source of the report', () => {
    const includes = { resolver: virtualResolver({ 'part.crv': '====== Total $&\n' }) }
    const [entry] = renderWithDiagnostics('{{ part.crv @shift:1 }}\n', { includes }).diagnostics
    expect(entry?.message).toContain('Total $&')
  })
})
