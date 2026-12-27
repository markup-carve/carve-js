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

describe('what the write keeps of a tree', () => {
  const classed = (node: Inline): Inline => ({ ...node, attrs: { classes: ['x'] } }) as Inline
  const lost = paragraph(classed(text('xyz')))
  const div = (title: Inline[]): Block => ({ type: 'div', title, children: [paragraph(text('!'))] })
  const writeExtension = (children: Inline[], fallback: Inline[], ...behind: Inline[]): string => {
    const extension = { type: 'inline_extension', name: 'x.y', version: '1', props: { k: 'v' }, children, fallback } as Inline
    return writeWithDiagnostics({
      type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }],
      children: [lost, paragraph(text('a'), extension, ...behind)],
    }).source
  }

  it('is a title with joined code spans', () => {
    expect(write(lost, div([code('<'), code('b>'), text('{.x}')]))[0]).toBe('xyz\n\n::: "`<b>`\\{.x}"\n!\n:::\n')
  })

  it('is the title without a report of two with the same letters', () => {
    expect(write(div([text('b{.x}\n')]), div([classed(code('b'))]))[0]).toBe(':::\n!\n:::\n\n::: "`b`{.x}"\n!\n:::\n')
  })

  it('is a caption that goes on as a paragraph', () => {
    const caption = { type: 'caption', children: [paragraph(text('hey\n\n{.x}\nyo'))] }
    expect(write(lost, { type: 'block_quote', children: [paragraph(text('i'))], caption } as Block)[0]).toContain('\\{.x}')
  })

  it('is no empty title', () => {
    const children = [paragraph(code('a'), code('b'), text('{.x}')), lost]
    expect(writeWithDiagnostics({ type: 'document', astVersion: '3.0', metadata: { title: [] }, children }).source)
      .toBe('`ab`\\{.x}\n\nxyz\n')
  })

  it('is each letter of joined code spans', () => {
    expect(write(lost, paragraph(code('<'), code('b>'), text('{.x}')), paragraph(text('b')))[0]).toBe('xyz\n\n`<b>`\\{.x}\n\nb\n')
    expect(write(paragraph(code('<'), code('ab'), text('{.x}')), paragraph(classed(code('ab'))))[0]).toBe('`<ab`\\{.x}\n\n`ab`{.x}\n')
  })

  it('is a code span in a text behind another one', () => {
    expect(write(paragraph(code('a'), text('\n\n`<foo>`')))[0]).toBe('`a`\n\n\\`<foo>`\n')
  })

  it('is the text of a ruby', () => {
    const pair = { type: 'ruby_pair', base: [text('a')], annotation: [text('bc')] }
    const ruby = { type: 'ruby', pairs: [pair] } as Inline
    expect(write(lost, paragraph(ruby, code('a'), code('b'), text('{.x}')), paragraph(text('c')))[0])
      .toBe('xyz\n\na(bc)`ab`\\{.x}\n\nc\n')
  })

  it('is the fallback of an extension, not its children', () => {
    expect(writeExtension([text('[Read more](u)')], [{ type: 'link', href: 'u', children: [text('Read more')] }])).toBe('xyz\n\na[Read more](u)\n')
    expect(writeExtension([text('abcdefgh{.x}')], [classed(code('abcdefgh'))])).toBe('xyz\n\na`abcdefgh`{.x}\n')
  })

  it('is a fallback between two texts', () => {
    expect(writeExtension([], [text('q')], text('abcdefgh\n\n{.x}\nyo'))).toBe('xyz\n\naqabcdefgh\n\n\\{.x}\nyo\n')
  })

  it('is the class behind an empty code span as text', () => {
    const twice = paragraph(code('a'), code('b'), text('{.x}{.x}'))
    expect(write(twice, paragraph(classed(code(''))))[0]).toBe('`ab`\\{.x}\\{.x}\n\n``{.x}\n')
  })

  it('is the class of the last code span, not a line that spells it', () => {
    expect(write(paragraph(text('g\n\n{.x}\njk'), code('l'), classed(code('n'))))[0]).toBe('g\n\n\\{.x}\njk`ln`{.x}\n')
  })

  it('is the caption of a block that a cell or a caption takes in as text', () => {
    const quote = (...children: Block[]): Block =>
      ({ type: 'block_quote', children: [paragraph(text('i'))], caption: { type: 'caption', children } }) as Block
    const inner = quote(paragraph(code('a'), code('b'), text('{.x}')))
    expect(write(lost, quote(inner))[0]).toBe('xyz\n\n> i\n^ i `ab`\\{.x}\n')
    const image = { type: 'image', src: 'u', alt: 'a' } as Inline
    expect(write(quote({ type: 'div', title: [text('a')], children: [paragraph(image, text('![a](u)'))] }))[0])
      .toBe('> i\n^ a ![a](u)!\\[a](u)\n')
    const row = { type: 'table_row', children: [{ type: 'table_cell', header: false, children: [inner] }] }
    const table = { type: 'table', columns: [], children: [{ type: 'table_body', children: [row] }] } as unknown as Block
    expect(write(lost, table)[0]).toBe('xyz\n\n| i `ab`\\{.x} |\n')
  })

  it('is no title in the metadata, and no short caption', () => {
    const q = classed(paragraph(text('q')) as never) as unknown as Block
    const kept = '{.x}\nq\n'
    for (const metadata of [{ title: [text('{.x}')] }, { bibliography: { title: [text('{.x}')] } }]) {
      expect(write({ ...paragraph(text('a')), metadata }, q)[0]).toBe(`a\n\n${kept}`)
    }
    const caption = { type: 'caption', children: [paragraph(text('i'))], short: [text('{.x}')] }
    expect(write({ type: 'block_quote', children: [paragraph(text('i'))], caption } as Block, q)[0]).toBe(`> i\n^ i\n\n${kept}`)
  })

  it('is the class of a block behind an empty value', () => {
    const q = classed(paragraph(text('q')) as never) as unknown as Block
    const raw = { type: 'raw_inline', format: 'html', value: '' } as Inline
    expect(write(paragraph(classed(raw)), q)[0]).toBe('``{=html}\n\n{.x}\nq\n')
    expect(write(paragraph(code('a'), classed(code(''))), q)[0]).toBe('`a`{.x}\n\n{.x}\nq\n')
    const block = classed({ type: 'code_block', value: '' } as never) as unknown as Block
    const caption = { type: 'caption', children: [block] }
    expect(write({ type: 'block_quote', children: [paragraph(text('i'))], caption } as Block, q)[0]).toBe('> i\n\n{.x}\nq\n')
  })

  it('is an id before two texts that spell it', () => {
    const node: Inline = { type: 'emphasis', attrs: { id: 'i' }, children: [text('b')] }
    expect(write(paragraph(text('\nabc'), node, text('{#i}{#i}')))[0]).toContain('{/b/}{#i}')
  })
})
