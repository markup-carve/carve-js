// carve#8736: a caption that starts with several hard breaks keeps each of them (C2-B-234, C2-W-117).
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { formatWithDiagnostics, importDocument, writeWithDiagnostics } from '../public/index.ts'

const HARD: Inline = { type: 'hard_break' }
const SOFT: Inline = { type: 'soft_break' }
const X: Inline = { type: 'text', value: 'x' }
const caption = (...children: Inline[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children: [
  { type: 'block_quote', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'q' }] }],
    caption: { type: 'caption', children: [{ type: 'paragraph', children }] } }] })

describe('a caption that starts with breaks', () => {
  it.each([
    '![](a)\n^ \\\n  \\\n  x\n',
    '> q\n^ \\\n  \\\n  \\\n  x\n',
  ])('formats %j to itself', (source) => {
    expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
  })

  it.each<[Inline[], number[]]>([
    [[SOFT, HARD, HARD, X], [0]],
    [[HARD, SOFT, HARD, SOFT, X], [1, 3]],
  ])('reports the soft breaks alone: %j', (children, lost) => {
    const { source, diagnostics } = writeWithDiagnostics(caption(...children))
    expect(source).toBe('> q\n^ \\\n  \\\n  x\n')
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual(
      lost.map((at) => ['structure-unspellable', `/children/0/caption/children/0/children/${at}`]))
  })

  it('imports both breaks of a figcaption', () => {
    const html = '<figure><img src=a alt=""><figcaption><br><br>x</figcaption></figure>'
    expect(importDocument(html, { from: 'html' }).source).toBe('![](a)\n^ \\\n  \\\n  x\n')
  })
})
