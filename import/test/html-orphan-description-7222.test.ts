import { describe, expect, it } from 'vitest'
import { parse, render, validateTree } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

describe('carve#7222: leading orphan HTML descriptions', () => {
  it('keeps the orphan body before the remaining definition list', () => {
    const result = importDocument('<dl><dd>Orphan</dd><dt>T</dt><dd>D</dd></dl>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe('Orphan\n\n:: T\n: D\n')
    expect(render(parse(result.source))).toBe('<p>Orphan</p>\n<dl>\n  <dt>T</dt>\n  <dd>D</dd>\n</dl>')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired'])
  })

  it('keeps a nested list in an orphan body as a separate list', () => {
    const result = importDocument('<dl><dd><dl><dt>x</dt><dd>y</dd></dl></dd><dt>t</dt><dd>d</dd></dl>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe(':: x\n: y\n\n\n\n:: t\n: d\n')
    expect(render(parse(result.source))).toBe('<dl>\n  <dt>x</dt>\n  <dd>y</dd>\n</dl>\n<dl>\n  <dt>t</dt>\n  <dd>d</dd>\n</dl>')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired'])
  })

  it('repairs descriptions across allowed div groups and keeps siblings', () => {
    const result = importDocument('<p>Before</p><dl><div><dd>A</dd><dd>B</dd></div>'
      + '<div><dt>T</dt><dd>D</dd></div></dl><p>After</p>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe('Before\n\nA\n\nB\n\n:: T\n: D\n\nAfter\n')
    expect(render(parse(result.source))).toBe(render(result.document))
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired', 'import-structure-repaired'])
  })

  it('keeps the body when the list has no term', () => {
    const result = importDocument('<dl><dd>A</dd><dd><p>B</p></dd></dl>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe('A\n\nB\n')
    expect(render(parse(result.source))).toBe(render(result.document))
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired', 'import-structure-repaired'])
  })

  it('keeps orphan attributes on a native wrapper', () => {
    const result = importDocument('<dl><dd id="orphan" lang="fr">Orphan</dd><dt>T</dt><dd>D</dd></dl>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe('{#orphan :fr}\n:::\nOrphan\n:::\n\n:: T\n: D\n')
    expect(render(parse(result.source))).toBe(render(result.document))
    expect(render(result.document)).toContain('<div id="orphan" lang="fr">')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired'])
  })

  it('keeps list attributes when every description is orphaned', () => {
    const result = importDocument('<dl id="list" lang="fr"><dd>Orphan</dd></dl>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe('{#list :fr}\n:::\nOrphan\n:::\n')
    expect(render(parse(result.source))).toBe(render(result.document))
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired'])
  })

  it('keeps list language over the orphan and the remaining list', () => {
    const result = importDocument('<dl id="list" lang="fr"><dd>Bonjour</dd><dt>T</dt><dd>D</dd></dl>', { from: 'html' })
    validateTree(result.document)
    expect(result.source).toBe('{#list :fr}\n:::\nBonjour\n\n:: T\n: D\n:::\n')
    expect(render(parse(result.source))).toBe(render(result.document))
    expect(render(result.document)).toContain('<div id="list" lang="fr">')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired'])
  })
})
