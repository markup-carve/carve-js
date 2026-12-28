// C2-W-117, C2-W-124: a raw block written as text keeps its fences text, so none takes in the blocks behind it (carve#8919).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, render, writeWithDiagnostics } from '../src/index.ts'

const raw = (format: string, value: string): Block => ({ type: 'raw_block', format, value })
const code = (value: string): Block => ({ type: 'code_block', value })
const paragraph = (value: string): Block => ({ type: 'paragraph', children: [{ type: 'text', value }] })

type TopBlock = DocumentNode['children'][number]

function write(...children: TopBlock[]): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

const lost = (path: string): string => `structure-unspellable ${path}`
const lostFormat = (path: string): string => `field-unspellable ${path}/format`

describe('a raw block written as text', () => {
  it('leaves the paragraph and the code block behind it', () => {
    const [source, reports] = write(raw('=1', 'a\n'), paragraph('b'), code('a\n'))
    expect(source).toBe('\\```==1\na\n\\```\n\nb\n\n```\na\n```\n')
    expect(reports).toEqual([lost('/children/0')])
    expect(render(source).trim()).toBe('<p>```==1\na\n```</p>\n<p>b</p>\n<pre><code>a\n</code></pre>')
  })

  it('does so before, between and behind code blocks', () => {
    expect(write(code('a\n'), raw('=1', 'a\n'), paragraph('b'), raw('1', ''), code('a\n'), code('c\n'))).toEqual([
      '```\na\n```\n\n\\```==1\na\n\\```\n\nb\n\n\\```=1\n\\```\n\n```\na\n```\n\n```\nc\n```\n',
      [lost('/children/1'), lost('/children/3')],
    ])
  })

  it('does so in a quote and in a list item', () => {
    const blocks = [raw('=1', 'a\n'), paragraph('b'), code('a\n')]
    expect(write({ type: 'block_quote', children: blocks })[0]).toBe('> \\```==1\n> a\n> \\```\n>\n> b\n>\n> ```\n> a\n> ```\n')
    expect(write({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose', children: [{ type: 'list_item', children: blocks }] })[0])
      .toBe('- \\```==1\n  a\n  \\```\n\n  b\n\n  ```\n  a\n  ```\n')
  })

  it('escapes the fences in its value', () => {
    expect(write(raw('=1', '```js\nx\n%%%\n  :::\n'), paragraph('b'), code('a\n'))).toEqual([
      '\\```==1\n\\```js\nx\n\\%%%\n  \\:::\n\\```\n\nb\n\n```\na\n```\n', [lost('/children/0')],
    ])
  })

  it('does so where the format holds a backtick', () => {
    const [source, reports] = write(raw('a`', 'x\n'), paragraph('b'), code('a\n'))
    expect(source).toBe('\\```=a\\`\nx\n\\```\n\nb\n\n```\na\n```\n')
    expect(reports).toEqual([lost('/children/0')])
  })
})

describe('the report of a raw block written as text', () => {
  it.each(['', '1', '=1', 'a`', 'é', ' html', '1\nx'])('is one at the block for the format %j', (format) => {
    expect(write(raw(format, 'a\n'), paragraph('b'))[1]).toEqual([lost('/children/0')])
    expect(write({ type: 'block_quote', children: [raw(format, 'a\n')] })[1]).toEqual([lost('/children/0/children/0')])
  })

  it('takes in that of its value, which has no final line feed', () => {
    expect(write(raw('1', 'a'))[1]).toEqual([lost('/children/0')])
    expect(write(raw('1', 'a\n'), code('a'))[1]).toEqual([lost('/children/0'), 'field-unspellable /children/1/value'])
  })

  it('leaves no markup in a value without a final line feed', () => {
    for (const value of ['*bold*', '/e/', 'x ^[n]', ':a:']) {
      const [source, reports] = write(raw('1', value), paragraph('b'))
      expect(source).toBe(write(raw('1', `${value}\n`), paragraph('b'))[0])
      expect(render(source)).toContain(`<p>\`\`\`=1\n${value}\n\`\`\`</p>`)
      expect(reports).toEqual([lost('/children/0')])
    }
  })

  it('is one at the format where the block stays a raw block', () => {
    expect(write(raw('a b', 'x\n'))[1]).toEqual([lostFormat('/children/0')])
    expect(write(raw('html', 'x\n'))[1]).toEqual([])
  })
})

describe('the value of a raw block written as text', () => {
  const page = (value: string): string => render(write(raw('1', value))[0]).trim()

  it('keeps its backticks as text', () => {
    expect(write(raw('1', '```\n'))[0]).toBe('\\`\\`\\`\\`=1\n\\```\n\\`\\`\\`\\`\n')
    expect(page('```\n')).toBe('<p>````=1\n```\n````</p>')
    expect(page('x `` y\n')).toBe('<p>```=1\nx `` y\n```</p>')
    expect(page('x ``` y\n')).toBe('<p>```=1\nx ``` y\n```</p>')
    expect(page('\\` z `\n')).toBe('<p>```=1\n` z `\n```</p>')
  })

  it('keeps its comments as text', () => {
    expect(page('```js\n%% gone\nx %% gone\n')).toBe('<p>```=1\n```js\n%% gone\nx %% gone\n```</p>')
    expect(page('a {% b %} c\n')).toBe('<p>```=1\na {% b %} c\n```</p>')
  })
})

describe('text beside a link that is escaped as a whole', () => {
  it('gives no image', () => {
    const link: Inline = { type: 'link', href: 'legit', children: [{ type: 'text', value: 'OK' }] }
    const images = { type: 'text' as const, value: '!['.repeat(4) + 'z' + '](u)'.repeat(4) }
    const [source] = write({ type: 'paragraph', children: [
      link, { type: 'text', value: ' ' }, { type: 'code', value: 'a' }, { type: 'code', value: 'b' }, images,
    ] })
    expect(render(source)).not.toContain('<img')
  })
})

describe('a node of the tree beside a text of nested brackets', () => {
  const nested = (count: number): Inline => ({ type: 'text', value: '!['.repeat(count) + 'z' + '](u)'.repeat(count) })
  const escaped = (count: number): string => '!\\['.repeat(count) + 'z' + '](u)'.repeat(count)
  const lost: Inline[] = [{ type: 'code', value: 'a' }, { type: 'code', value: 'b' }]
  const link: Inline = { type: 'link', href: 'legit', children: [{ type: 'text', value: 'OK' }] }
  const image: Inline = { type: 'image', src: 'pic', alt: 'i' }
  const line = (...children: Inline[]): [string, string[]] => write({ type: 'paragraph', children })

  it('stays a link, with its attributes', () => {
    expect(line({ ...link, attrs: { classes: ['k'] } }, ...lost, nested(9)))
      .toEqual([`[OK](legit){.k}\`ab\`${escaped(9)}\n`, ['structure-unspellable /children/0/children/2']])
  })

  it('stays a link that holds brackets', () => {
    const outer: Inline = { type: 'link', href: 'legit', children: [{ type: 'link', href: 'u v', children: [{ type: 'code', value: 'c' }] }] }
    const [source] = line(outer, ...lost, nested(6))
    expect(source).toBe(`[\\[\`c\`\\](u v)](legit)\`ab\`${escaped(6)}\n`)
    expect(render(source)).toContain('<a href="legit">[<code>c</code>](u v)</a>')
  })

  it('stays an image, behind the text, before it and between two', () => {
    expect(line(...lost, nested(6), image)[0]).toBe(`\`ab\`${escaped(6)}![i](pic)\n`)
    expect(line(...lost, image, nested(6))[0]).toBe(`\`ab\`![i](pic)${escaped(6)}\n`)
    expect(line(...lost, nested(3), image, nested(3))[0]).toBe(`\`ab\`${escaped(3)}![i](pic)${escaped(3)}\n`)
  })

  it('stays an inline footnote that holds brackets', () => {
    const note: Inline = { type: 'inline_footnote', children: [{ type: 'text', value: 'note [x] ok' }] }
    expect(line(note, ...lost, nested(4))[0]).toBe(`^[note \\[x\\] ok]\`ab\`${escaped(4)}\n`)
  })

  it('stays a reference behind a text with the same target', () => {
    const { children } = parse('[OK][r]\n\n[r]: x(y)')
    const [source] = write(raw('1', '[z](x(y))\n'), ...children)
    expect(source).toBe('\\```=1\n\\[z](x(y))\n\\```\n\n[OK][r]\n\n[r]: x(y)\n')
  })

  it('stays a reference before a text with the same target', () => {
    const [ok, definition] = parse('[OK][r]\n\n[r]: x(y)').children
    if (ok === undefined || definition === undefined) throw new Error('no reference')
    expect(write(ok, raw('1', '[z](x(y))\n'), definition)[0])
      .toBe('[OK][r]\n\n\\```=1\n\\[z](x(y))\n\\```\n\n[r]: x(y)\n')
  })

  it('gives no image or footnote where the text nests only those', () => {
    const { children } = parse('[r]: ref')
    const references: Inline = { type: 'text', value: '!['.repeat(4) + 'x' + '][r]'.repeat(4) }
    expect(render(write({ type: 'paragraph', children: [...lost, references] }, ...children)[0])).not.toContain('<img')
    expect(line(...lost, { type: 'text', value: '^['.repeat(4) + 'x' + ']'.repeat(4) })[0]).toBe('`ab`' + '^\\['.repeat(4) + 'x]]]]\n')
  })

  it('stays a reference before such a text and beside a link with that target', () => {
    const [first, definition] = parse('[OK][r] [KO](x(y))\n\n[r]: x(y)').children
    if (first === undefined || definition === undefined) throw new Error('no reference')
    expect(write(first, raw('1', '[z](x(y))\n'), definition)[0])
      .toBe('[OK][r] [KO](x(y))\n\n\\```=1\n\\[z](x(y))\n\\```\n\n[r]: x(y)\n')
  })

  it('gives no reference from a text where another link is lost', () => {
    const { children } = parse('[r]: ref')
    const unspellable: Inline = { type: 'link', href: 'u v', children: [{ type: 'text', value: 'l' }] }
    const [source] = write({ type: 'paragraph', children: [unspellable, ...lost, { type: 'text', value: '[z][r]' }, nested(6)] }, ...children)
    expect(render(source)).not.toContain('<a href="ref"')
  })

  it('gives no reference from nested ones of a text where another link is lost', () => {
    const { children } = parse('[r]: ref')
    const unspellable: Inline = { type: 'link', href: 'u v', children: [{ type: 'text', value: 'l' }] }
    const [source] = write({ type: 'paragraph', children: [unspellable, ...lost, { type: 'text', value: '[[[z][r]][r]' }] }, ...children)
    expect(render(source)).not.toContain('<a href="ref"')
  })

  it('stays a reference behind a raw block that spells one', () => {
    const { children } = parse('=== [ref][r]\n\n[r]: dd')
    const [heading, definition] = children
    if (heading?.type !== 'heading' || definition === undefined) throw new Error('no heading')
    const unspellable: Inline = { type: 'link', href: 'u v', children: [{ type: 'code', value: 'c' }] }
    const [source] = write(raw('=1', '[r]: x\n'), { ...heading, children: [...heading.children, unspellable] }, definition)
    expect(source).toBe('\\```==1\n\\[r]: x\n\\```\n\n=== [ref][r][`c`](u v)\n\n[r]: dd\n')
  })

  it('gives no image or reference in a block quote with a lone backtick', () => {
    const { children } = parse('[r]: ref')
    const span: Inline = { type: 'span', attrs: { classes: ['k'] }, children: [{ type: 'text', value: 's' }] }
    const link: Inline = { type: 'link', href: 'legit', attrs: { classes: ['x'] }, children: [
      { type: 'text', value: '![['.repeat(5) + 'z' + '](v)](u)'.repeat(5) },
    ] }
    const [source] = write({ type: 'block_quote', children: [
      { type: 'paragraph', children: [
        span, { type: 'text', value: ' ' }, ...lost, { type: 'text', value: '['.repeat(10) + 'z' + ']{.x}'.repeat(3) }, { type: 'text', value: '`' }, link,
      ] },
      { type: 'paragraph', children: [span, ...lost, { type: 'text', value: '![['.repeat(4) + 'z' + '][r]'.repeat(3) }] },
    ] }, ...children)
    expect(render(source)).not.toContain('"ref"')
  })

  it('gives no image where the text also nests references', () => {
    const { children } = parse('[r]: ref')
    const [source] = write({ type: 'paragraph', children: [
      ...lost, nested(4), { type: 'text', value: ' ' + '!['.repeat(3) + 'x' + '][r]'.repeat(3) },
    ] }, ...children)
    expect(render(source)).not.toContain('<img')
  })

  it('stays a comment, a footnote reference and an autolink', () => {
    const [source] = line({ type: 'footnote_ref', key: 'q', namespace: 'footnote' }, { type: 'comment', form: 'braced', value: 'c' },
      { type: 'autolink', href: 'https://e.x' }, ...lost, nested(7))
    expect(source).toBe(`[^q]{% c %}<https://e.x>\`ab\`${escaped(7)}\n`)
  })
})

describe('a definition in the value of a raw block written as text', () => {
  it('stays text', () => {
    const [source] = write(raw('1', '[a]: x\n\n[a]: x\n[^b]: y\n'), paragraph('[a]'))
    expect(source).toBe('\\```=1\n\\[a]: x\n\n\\[a]: x\n\\[^b]: y\n\\```\n\n\\[a]\n')
    expect(render(source).trim()).toBe('<p>```=1\n[a]: x</p>\n<p>[a]: x\n[^b]: y\n```</p>\n<p>[a]</p>')
  })
})

describe('a raw block whose format reads back as its first word', () => {
  it('stays a raw block', () => {
    expect(write(raw('a b', 'x\n'), paragraph('b'))[0]).toBe('```=a b\nx\n```\n\nb\n')
  })

  it('leaves the footnote that holds it', () => {
    const footnote: TopBlock = { type: 'footnote', key: 'q', namespace: 'footnote', children: [raw('a b', 'x\n'), paragraph('b')] }
    expect(write(paragraph('n'), footnote)).toEqual(['n\n\n[^q]: ```=a b\n  x\n  ```\n\n  b\n', [lostFormat('/children/1/children/0')]])
  })

  it('has a fence longer than one in a later line of the format, behind the prefix of its container', () => {
    const [source, reports] = write({ type: 'block_quote', children: [raw('a\n```', 'x\n'), paragraph('b')] })
    expect(source).toBe('> ````=a\n> ```\n> x\n> ````\n>\n> b\n')
    expect(reports).toEqual([lostFormat('/children/0/children/0'), 'field-unspellable /children/0/children/0/value'])
  })
})
