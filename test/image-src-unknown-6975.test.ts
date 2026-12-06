import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { CarveRenderError, type ImageNode, render, writeWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph } from './support/tree.ts'

function strictRefusal(input: string): CarveRenderError {
  try { importDocument(input, { from: 'html', strictLosses: true }) } catch (error) {
    if (error instanceof CarveRenderError) return error
    throw error
  }
  throw new Error('the strict import returned a result')
}

describe('carve#6975: an image with neither src nor key', () => {
  it('C2-M-050: an img without src keeps the image, its alt, title and other attributes, and reports nothing', () => {
    const result = importDocument('<p>a <img alt="A" title="T" class="c"> b</p>', { from: 'html' })
    expect((result.tree.children[0] as { children: unknown[] }).children[1])
      .toEqual({ type: 'image', alt: 'A', tooltip: 'T', attrs: { classes: ['c'] } })
  })

  it('C2-M-051: a denied src still falls back to the alt text', () => {
    const result = importDocument('<p><img src="javascript:x" alt="A"></p>', { from: 'html' })
    expect(result.source).toBe('A\n')
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['import-destination-denied'])
  })

  it('C2-W-011: the writer writes an empty destination and reports image-src-unknown at the image', () => {
    const image: ImageNode = { type: 'image', alt: 'A', tooltip: 'T' }
    const result = writeWithDiagnostics(documentOf(paragraph('a ', image, ' b')))
    expect(result.source).toBe('a ![A]( "T") b\n')
    expect(result.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([['image-src-unknown', '/children/0/children/1']])
  })

  it('C2-W-011: an image with neither alt nor src reports both codes', () => {
    const result = writeWithDiagnostics(documentOf({ ...paragraph({ type: 'image' }), role: 'image' }))
    expect(result.source).toBe('![]()\n')
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['image-alt-unknown', 'image-src-unknown'])
  })

  it('C2-W-011: a reference image has a key and is no loss', () => {
    const result = writeWithDiagnostics(documentOf(paragraph('a ', { type: 'image', alt: 'A', key: 'g', namespace: 'link', refForm: 'full' })))
    expect(result.diagnostics.map((entry) => entry.code)).not.toContain('image-src-unknown')
  })

  it('C2-T-034: an import does not fail on it, strict losses does', () => {
    const lazy = importDocument('<p><img data-src="x.png" alt="A"></p>', { from: 'html' })
    expect(lazy.source).toBe('![A](){data-src=x.png}\n')
    expect(lazy.diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([['image-src-unknown', 'warning']])
    // carve#7720 ruling B: a strict import with an unallowed loss refuses instead of returning the result.
    const strict = strictRefusal('<p><img data-src="x.png" alt="A"></p>').diagnostics
    expect(strict.map((entry) => [entry.code, entry.severity])).toEqual([['image-src-unknown', 'error']])
  })

  it('C2-H-080: the renderer writes src=""', () => {
    expect(render(documentOf(paragraph({ type: 'image', alt: 'A' })))).toContain('<img src="" alt="A">')
  })
})
