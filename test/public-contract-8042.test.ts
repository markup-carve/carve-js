import { describe, expect, expectTypeOf, it } from 'vitest'
import { CarveOptionError, formatSourcePatch, type Labels, parseWithLayout, render, RESERVED_WRITER_TARGETS } from '../public/index.ts'
import { EXPORT_TARGETS, exportWriters } from '../public/export.ts'
import { citations, codeGroup, colorSwatch, fencedRender, linkPolicy, spoiler, tabNormalize, tabs } from '../public/extensions.ts'

describe('the 0.2.1 public API contract', () => {
  it('uses the same byte range names in layout and source patches', () => {
    const layout = parseWithLayout('ä').layout.nodes[0]!
    expect(layout).toMatchObject({ startOffset: 0, endOffset: 2 })
    expect('startByte' in layout).toBe(false)
    const result = formatSourcePatch('ä  ')
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') return
    expect(result.patch.edits.length).toBeGreaterThan(0)
    expect(result.patch.edits[0]).toHaveProperty('startOffset')
    expect(result.patch.edits[0]).toHaveProperty('endOffset')
    expect(result.patch.edits[0]).not.toHaveProperty('startByte')
  })

  it('refuses misspelled core labels and accepts namespaced extension labels', () => {
    expectTypeOf<Labels['carve.details']>().toEqualTypeOf<string>()
    const error = (() => {
      try { render('a', { labels: { footnoteBacklinnk: 'Back' } as never }) } catch (found) { return found }
      return null
    })()
    expect(error).toBeInstanceOf(CarveOptionError)
    expect((error as CarveOptionError).path).toBe('/labels/footnoteBacklinnk')
    expect(render('a', { labels: { 'carve.details': 'Details' } })).toBe('<p>a</p>')
    expect(render('a', { labels: { 'carve.fencedRender.mermaid': 'Diagram', 'carve.spoilerBlock': 'Spoiler' } }))
      .toBe('<p>a</p>')
  })

  it('registers tabs as a bundle and refuses invalid modes with option errors', () => {
    const source = ':::: tabs\n::: tab "First"\nBody\n:::\n::::\n'
    expect(render(source, tabs())).toContain('First')
    expect(() => tabs({ mode: 'bad' as never })).toThrow(CarveOptionError)
    expect(() => codeGroup({ mode: 'bad' as never })).toThrow(CarveOptionError)
    expect(() => citations({ mode: 'bad' as never })).toThrow(CarveOptionError)
    expect(() => colorSwatch({ shape: 'bad' as never })).toThrow(CarveOptionError)
    expect(() => fencedRender({ language: [] })).toThrow(CarveOptionError)
    expect(() => tabNormalize({ width: -1 })).toThrow(CarveOptionError)
    expect(() => linkPolicy({ allowedSchemes: ['https'] } as never)).toThrow(CarveOptionError)
    expect(linkPolicy({ allow: ['https'] }).extensions).toHaveLength(1)
    for (const [options, path] of [[{ allow: [1] }, '/allow'], [{ deny: false }, '/deny'],
      [{ allow: ['https'], deny: ['file'] }, '/allow']] as const) {
      try {
        linkPolicy(options as never)
        throw new Error('an invalid scheme option was accepted')
      } catch (error) {
        expect(error).toBeInstanceOf(CarveOptionError)
        expect((error as CarveOptionError).path).toBe(path)
      }
    }
    expect(render('[x](file:///tmp/x)\n', { urlPolicy: { allow: ['file'] }, ...linkPolicy({ allow: ['file'] }) }))
      .toBe('<p><a href="file:///tmp/x">x</a></p>')
  })

  it('keeps the shared export target lists frozen', () => {
    expect(EXPORT_TARGETS).toBe(RESERVED_WRITER_TARGETS)
    expect(Object.isFrozen(EXPORT_TARGETS)).toBe(true)
    expect(Object.isFrozen(exportWriters)).toBe(true)
  })

  it('uses the block spoiler namespace for its label in both render modes', () => {
    const labels = { 'carve.spoiler': 'Inline', 'carve.spoilerBlock': 'Block' }
    const source = '::: spoiler\nx\n:::\n'
    for (const mode of ['interactive', 'static'] as const) {
      const html = render(source, { ...spoiler(), labels, mode })
      expect(html).toContain('Block')
      expect(html).not.toContain('Inline')
    }
  })
})
