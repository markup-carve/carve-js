// C2-W-088: where the same letters stand before a lost node and a text that spells it, their order tells them apart (carve#8861).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string, onclick?: string): Inline =>
  ({ type: 'text', value, ...(onclick === undefined ? {} : { attrs: { keyValues: [['onclick', onclick]] } }) })
const code = (value: string, onclick?: string): Inline =>
  ({ type: 'code', value, ...(onclick === undefined ? {} : { attrs: { keyValues: [['onclick', onclick]] } }) })
const raw = (value: string): Inline => ({ type: 'raw_inline', format: 'html', value })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })

/** The source of the blocks, and its losses. */
function write(...children: Block[]): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code: kind, path }) => `${kind} ${path}`)]
}

describe('a text behind the same letters as a lost node', () => {
  it('stays text beside a lost raw node', () => {
    const lost = paragraph(code('q'), raw('<script>alert(1)</script>'))
    expect(write(lost, paragraph(code('<script>'), code('alert(1)</script>'), text('{=html}')))).toEqual([
      '`q``<script>alert(1)</script>`\\{=html}\n\n`<script>alert(1)</script>`\\{=html}\n',
      ['structure-unspellable /children/0/children/0', 'structure-unspellable /children/1/children/1'],
    ])
  })

  it('stays text beside a lost attribute', () => {
    const lost = paragraph(text('click here now', 'y'))
    expect(write(lost, paragraph(text('click here '), code('no'), code('w'), text('{onclick=y}')))).toEqual([
      'click here now\n\nclick here `now`\\{onclick=y}\n',
      ['field-unspellable /children/0/children/0/attrs', 'structure-unspellable /children/1/children/2'],
    ])
  })

  it('stays text where the title before it is lost', () => {
    const title = [text('a\nb'), code('c', 'z')]
    const div: Block = { type: 'div', title, children: [paragraph(code('d', 'y'))] }
    expect(write(div, paragraph(code('d'), code('e'), text('{onclick=y}')), paragraph(code('d', 'y')))[0])
      .toBe(':::\n`d`{onclick=y}\n:::\n\n`de`\\{onclick=y}\n\n`d`{onclick=y}\n')
  })
})

describe('attributes that the parse joins', () => {
  const classed = (node: Inline, name: string): Inline => ({ ...node, attrs: { classes: [name] } }) as Inline

  it('stay apart from a text behind them', () => {
    const lost = paragraph(classed(text('z'), 'x'))
    expect(write(lost, paragraph(code('a'), classed(code('b'), 'k'), text('{.x}')))[0]).toBe('z\n\n`ab`{.k}\\{.x}\n')
    expect(write(lost, paragraph(classed(text('abc'), 'k'), code('!'), code('?'), text('{.x}')))[0]).toBe('z\n\nabc`!?`\\{.x}\n')
  })
})

describe('a lost title', () => {
  it('says nothing about the raw node behind it', () => {
    const div: Block = { type: 'div', title: [text('abcdefgh{=html}\n')], children: [paragraph(text('intro'))] }
    expect(write(div, paragraph(raw('abcdefgh')))[0]).toBe(':::\nintro\n:::\n\n`abcdefgh`{=html}\n')
  })

  it('is told from another title with the same letters', () => {
    const div = (title: string): Block => ({ type: 'div', title: [text(title)], children: [paragraph(text('intro'))] })
    expect(write(div('abcdefgh{=html}\n'), paragraph(raw('abcdefgh')), div('abcdefgh'))[0])
      .toBe(':::\nintro\n:::\n\n`abcdefgh`{=html}\n\n::: "abcdefgh"\nintro\n:::\n')
  })

  it('says nothing about the images in front of it', () => {
    const image: Inline = { type: 'image', src: 'u', alt: 'b' }
    const div: Block = { type: 'div', title: [text('t\nt')], children: [paragraph(image, text('![c](u)'))] }
    expect(write(paragraph(text('![a](u)')), div)[0]).toBe('!\\[a](u)\n\n:::\n![b](u)!\\[c](u)\n:::\n')
  })

  it('needs no alt text of an image', () => {
    expect(write(paragraph({ type: 'image', src: 'u' }))[0]).toBe('![](u)\n')
  })
})

describe('a node beside its twin in one paragraph', () => {
  const lost = paragraph(text('x', 'z'))
  const spelled = [code('a'), code('b'), text('{=html}')]

  it('stays raw in either order', () => {
    expect(write(lost, paragraph(raw('ab'), text(' '), ...spelled))[0]).toBe('x\n\n`ab`{=html} `ab`\\{=html}\n')
    expect(write(lost, paragraph(...spelled, text(' '), raw('ab')))[0]).toBe('x\n\n`ab`\\{=html} `ab`{=html}\n')
  })

  it('stays raw where empty paragraphs are dropped', () => {
    expect(write(lost, paragraph(), paragraph(...spelled, text(' '), raw('ab')), paragraph())[0]).toBe('x\n\n`ab`\\{=html} `ab`{=html}\n')
  })

  it('keeps its attribute beside a text that spells it', () => {
    const twins = [code('a', 'y'), text(' '), code('a'), text('{onclick=y}')]
    expect(write(paragraph(text('a', 'y')), paragraph(...twins))[0]).toBe('a\n\n`a`{onclick=y} `a`\\{onclick=y}\n')
  })
})

describe('what stands between two letters', () => {
  const classed = (node: Inline): Inline => ({ ...node, attrs: { classes: ['x'] } }) as Inline
  const lost = paragraph(classed(text('xyz')))

  it('goes on behind a node that shows nothing', () => {
    const empty: Inline = { type: 'emphasis', children: [] }
    expect(write(lost, paragraph(text('hey\n\n'), empty, text('{.x}\nyo')))[0]).toContain('\\{.x}')
  })

  it('is not sorted across paragraphs', () => {
    expect(write(lost, paragraph(text('<b>\n\n{.x}\nyo')))[0]).toContain('\\{.x}')
  })

  it('keeps the class of a code span without letters', () => {
    expect(write(paragraph(classed(text('a')), text(' {.x} '), classed(code('!'))))[0]).toContain('`!`{.x}')
  })

  it('is matched where all paragraphs are equal', () => {
    const twins = [text('click here now', 'y'), text(' click here '), code('no'), code('w'), text('{onclick=y}')]
    const source = write(paragraph(text('gone', 'y')), ...Array.from({ length: 9 }, () => paragraph(...twins)))[0]
    expect(source).toBe(`gone\n${'\nclick here now click here `now`\\{onclick=y}\n'.repeat(9)}`)
  })

  it('takes a backslash for each text that spells the class', () => {
    expect(write(lost, paragraph(code('!'), code('?'), text('{.x}{.x}')))[0]).toBe('xyz\n\n`!?`\\{.x}\\{.x}\n')
  })

  it('keeps the id of a node before a text that spells it', () => {
    const node: Inline = { type: 'emphasis', attrs: { id: 'i' }, children: [text('b')] }
    expect(write(paragraph(text('\nabc'), node, text('{#i}')))[0]).toContain('{/b/}{#i}')
  })

  it('takes the backslash in the fallback of an extension', () => {
    const fallback = [code('a'), code('b'), text('{.x}')]
    const extension = { type: 'inline_extension', name: 'x.y', version: '1', props: { k: 'v' }, children: [], fallback } as Inline
    const tree: DocumentNode = {
      type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }],
      children: [lost, paragraph(extension)],
    }
    expect(writeWithDiagnostics(tree).source).toBe('xyz\n\n`ab`\\{.x}\n')
  })

  it('keeps the link of a copied citation', () => {
    const citation: Inline = { type: 'citation_group', raw: '[link](u)', children: [{ type: 'citation', key: 'a', namespace: 'citation' }] }
    expect(write(lost, paragraph(citation))[0]).toBe('xyz\n\n[link](u)\n')
  })
})
