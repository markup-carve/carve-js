// carve#7287: the leaf extension line `::name[label]{attrs}` (C2-B-238, C2-B-239) beyond the clause cases.
import { describe, expect, it } from 'vitest'
import { format, parse, render, write, writeWithDiagnostics } from '../src/index.ts'
import { type BlockExtensionNode, type DocumentNode } from '../src/ast.ts'
import { toMarkdown, toPlainText } from '../src/export/index.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { importDocument } from '../import/src/index.ts'
import { lint } from '../lint/lint.ts'

const tree = (children: unknown[]): DocumentNode => ({ type: 'document', astVersion: '2.0', children } as DocumentNode)

describe('the leaf extension line', () => {
  it('stands in every container a block may start in', () => {
    const html = render('- ::a[x]\n\n> ::b[y]\n\n::: box\n::c[z]\n:::\n\n:: t\n: ::d[w]\n')
    for (const name of ['a', 'b', 'c', 'd']) expect(html).toContain(`<div class="ext-${name}">`)
  })

  it('merges the attribute line first and the glued blocks after it (C2-I-039)', () => {
    expect(render('{#a .b k=1}\n::x[y]{#c .d k=2}\n')).toBe('<div id="c" class="ext-x b d" k="2">y</div>')
  })

  it('is text in a line block and below paragraph text (C2-B-239)', () => {
    expect(render('::: |\n::a[x]\n:::\n')).toContain('::a[x]')
    expect(render('p\n::a[x]{.c}\n')).toBe('<p>p\n::a<span class="c">x</span></p>')
  })
})

describe('writing a leaf extension (C2-W-160)', () => {
  it('writes one line with its attributes glued to the bracket', () => {
    expect(format('{.c}\n::a[x *y*]{#i}\n')).toBe('::a[x *y*]{#i .c}\n')
    expect(format('::a[]{}\n')).toBe('::a[]\n')
  })

  it('escapes the text brackets that the line shape would count', () => {
    for (const source of ['::a[x\\]]\n', '::a[\\[x]\n', '::a[[x]]\n', '::a[x\\]y\\[z]\n']) expect(format(source)).toBe(source)
  })

  it('counts the brackets of a code span in the label as the line shape does', () => {
    for (const source of ['::a[[`x]`]\n', '::a[`[`]\n']) expect(format(source)).toBe(source)
  })

  it('escapes a paragraph line that would read as a leaf line in fmt as in write', () => {
    const source = '{.z}\n::a[`[` x\\]]\n'
    expect(parse(format(source)).children[0]?.type).toBe('paragraph')
    expect(format(source)).toBe(write(parse(source)))
  })

  it('reports a label with a line break as field-unspellable', () => {
    const out = writeWithDiagnostics(tree([{ type: 'leaf_extension', name: 'a',
      children: [{ type: 'text', value: 'x' }, { type: 'soft_break' }, { type: 'text', value: 'y' }] }]))
    expect(out.diagnostics.map((entry) => entry.code)).toEqual(['field-unspellable'])
  })

  it('escapes a paragraph whose first line would read as a leaf extension (C2-W-092)', () => {
    const source = write(tree([{ type: 'paragraph', children: [{ type: 'text', value: '::a[x]' }] }]))
    expect(parse(source).children[0]?.type).toBe('paragraph')
  })
})

describe('a block leaf matcher (C2-X-080)', () => {
  const video: ExtensionDefinition = {
    name: 'demo.video', version: '1', matcher: { form: 'leaf', name: 'youtube' }, props: {}, slots: {},
    transform: (claim) => claim.form !== 'leaf' ? null : {
      type: 'block_extension', name: 'demo.video', version: '1', children: [],
      fallback: [{ type: 'paragraph', children: claim.children }],
    },
  }
  const source = '::youtube[Launch *video*]{.wide v=x}\n'

  it('claims the line with its name, label and attributes', () => {
    const node = parse(source, { extensions: [video] }).children[0] as BlockExtensionNode
    expect(node.type).toBe('block_extension')
    expect(node.source).toEqual({ form: 'leaf', name: 'youtube', body: 'Launch *video*' })
    expect(node.attrs).toEqual({ classes: ['wide'], keyValues: [['v', 'x']] })
  })

  it('writes the claimed node back as the line', () => {
    expect(write(parse(source, { extensions: [video] }))).toBe(source)
  })
})

describe('the other surfaces', () => {
  it('imports a div with an ext- class and inline content as a leaf extension (C2-M-035)', () => {
    const html = '<div id="v" class="ext-youtube wide" v="d">Launch <strong>video</strong></div>\n<div class="ext-embed"></div>'
    expect(importDocument(html, { from: 'html' }).source).toBe('::youtube[Launch *video*]{#v .wide v=d}\n\n::embed[]\n')
    expect(importDocument('<div class="ext-x"><p>b</p></div>', { from: 'html' }).source).toBe('::: ext-x\nb\n:::\n')
  })

  it('exports the label as a paragraph', () => {
    expect(toMarkdown(parse('::a[x *y*]\n')).output).toBe('x **y**\n')
    expect(toPlainText(parse('::a[x *y*]\n\n::b[]\n')).output).toBe('x y\n')
  })

  it('degrades to the text of its label under a profile (C2-H-165)', () => {
    expect(render('::a[x *y*]{.c}\n', { profile: 'minimal' })).toBe('<p>x y</p>')
  })

  it('lints the inline content of its label', () => {
    expect(lint('::a[see [^n]]\n').map((entry) => entry.code)).toContain('unresolved-footnote')
  })
})
