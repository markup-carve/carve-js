import { childNodes, type Node } from '../src/ast.ts'
import { expect, it } from 'vitest'
import { CarveWriteError, parse, write, writeWithDiagnostics } from '../src/index.ts'

it.each(['x', '> x', '- x', '[^n]: x', '> - x', '- > x'])(
  'reports the image interrupted after surviving code in %s', (host) => {
    const tree = parse(host)
    let paragraph: Node | undefined = tree.children[0]
    let path = '/children/0'
    while (paragraph && paragraph.type !== 'paragraph' && 'children' in paragraph) {
      paragraph = paragraph.children[0]
      path += '/children/0'
    }
    if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
    for (const alt of ['a\nb\n\nc', 'a\n\nb', 'a\n\nb\nc']) {
      paragraph.children = [{ type: 'code', value: 'c\n| d' }, { type: 'image', src: 'u', alt }]
      expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
        { code: 'structure-unspellable', path: path + '/children/1' },
      ])
      expect(() => write(tree)).toThrow(CarveWriteError)
    }
  },
)

it('keeps a spellable multiline image beside multiline code', () => {
  const source = '> `c\n> | d`![a\n> b](u)\n'
  expect(writeWithDiagnostics(parse(source))).toEqual({ source, diagnostics: [] })
})

it('locates the lost inline when its opener merges with preceding text', () => {
  const tree = parse('`c\n| d`x![a](u)')
  const paragraph = tree.children[0]
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  const image = paragraph.children[2]
  if (image?.type !== 'image') throw new Error('Expected an image')
  image.alt = 'a\n\nb'
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'structure-unspellable', path: '/children/0/children/2' },
  ])
})

it.each(['next', '`z`', '- item', '| cell |'])('keeps the following block aligned for %s', (next) => {
  const tree = parse('> x\n>\n> ' + next)
  const quote = tree.children[0]
  const paragraph = quote?.type === 'block_quote' ? quote.children[0] : undefined
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  paragraph.children = [{ type: 'code', value: 'c\n| d' }, { type: 'image', src: 'u', alt: 'a\n\nb' }]
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'structure-unspellable', path: '/children/0/children/0/children/1' },
  ])
})

it('retains the independent attribute loss on a following code paragraph', () => {
  const tree = parse('> x\n>\n> `z`')
  const quote = tree.children[0]
  if (quote?.type !== 'block_quote') throw new Error('Expected a quote')
  const [first, second] = quote.children
  const code = second?.type === 'paragraph' ? second.children[0] : undefined
  if (first?.type !== 'paragraph' || code?.type !== 'code') throw new Error('Expected two paragraphs')
  first.children = [{ type: 'code', value: 'c\n| d' }, { type: 'image', src: 'u', alt: 'a\nb\n\nc' }]
  code.attrs = { keyValues: [['k', 'x\ny']] }
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'structure-unspellable', path: '/children/0/children/0/children/1' },
    { code: 'field-unspellable', path: '/children/0/children/1/children/0/attrs/keyValues/0/1' },
  ])
})

it('does not blame a following code paragraph for a split text value', () => {
  const tree = parse('> x\n>\n> `z`')
  const quote = tree.children[0]
  const first = quote?.type === 'block_quote' ? quote.children[0] : undefined
  if (first?.type !== 'paragraph') throw new Error('Expected a paragraph')
  first.children = [{ type: 'text', value: 'a\n\nb' }]
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'field-unspellable', path: '/children/0/children/0/children/0/value' },
  ])
})

// C2-W-166: the second paragraph reads back bare, so it takes no backslash for the line of the first one.
it('keeps the following footnote block bare after an explicit break', () => {
  const tree = parse('[^f]: t\n- a\n\n  {.x}\n  \ntail\n')
  expect(write(tree)).toBe('[^f]: t\n  \\- a\n\n  {.x}\n\ntail\n')
})

it.each([
  ['| q |\nb', '\\| q |\nb'],
  ['***\nb', '\\***\nb'],
  ['****\n| q |\nb', '\\****\n\\| q |\nb'],
  ['| q |', '| q |'],
  ['***', '***'],
  ['| q\n**\nb', '| q\n**\nb'],
])('protects only complete block interrupters in image alt text %j', (tail, spelling) => {
  const tree = parse('> `c\n> | d`![a](u)')
  const quote = tree.children[0]
  const paragraph = quote?.type === 'block_quote' ? quote.children[0] : undefined
  const image = paragraph?.type === 'paragraph' ? paragraph.children[1] : undefined
  if (image?.type !== 'image') throw new Error('Expected an image')
  image.alt = 'a\n' + tail
  const source = '> `c\n> | d`![a\n> ' + spelling.replaceAll('\n', '\n> ') + '](u)\n'
  expect(writeWithDiagnostics(tree)).toEqual({ source, diagnostics: [] })
  expect(write(parse(source))).toBe(source)
})

it('tracks the supplied image index after adjacent text coalesces before surviving code', () => {
  const tree = parse('> x\n>\n> next')
  const quote = tree.children[0]
  const paragraph = quote?.type === 'block_quote' ? quote.children[0] : undefined
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  paragraph.children = [
    { type: 'code', value: 'c\n| d' }, { type: 'text', value: 'x' }, { type: 'text', value: 'y' },
    { type: 'code', value: 'z' }, { type: 'image', src: 'u', alt: 'a\n\nb' },
  ]
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'structure-unspellable', path: '/children/0/children/0/children/4' },
  ])
  expect(() => write(tree)).toThrow(CarveWriteError)
})

it('leaves pipe escaping to the table cell when alt lines are joined', () => {
  const tree = parse('| ![a](u) | other |')
  let image: Node | undefined = tree.children[0]
  while (image && image.type !== 'image') image = childNodes(image)[0]
  if (image?.type !== 'image') throw new Error('Expected an image')
  image.alt = 'a\n| q |\nb'
  expect(writeWithDiagnostics(tree).source).toBe('| ![a \\| q \\| b](u) | other |\n')
})

it('does not blame a later intact code span when its text sibling changes form', () => {
  const tree = parse('> ![a](u)\n>\n> `z`x')
  const quote = tree.children[0]
  if (quote?.type !== 'block_quote') throw new Error('Expected a quote')
  const [first, second] = quote.children
  if (first?.type !== 'paragraph' || second?.type !== 'paragraph') throw new Error('Expected paragraphs')
  first.children = [{ type: 'image', src: 'u', alt: 'a\n\nb' }]
  second.children[1] = { type: 'text', value: 'x\ny' }
  const paths = writeWithDiagnostics(tree).diagnostics.map(entry => entry.path)
  expect(paths).toContain('/children/0/children/0/children/0')
  expect(paths).not.toContain('/children/0/children/1/children/0')
})

it('retains the image loss when a surviving code span loses its direction', () => {
  const tree = parse('> x\n>\n> next')
  const quote = tree.children[0]
  const paragraph = quote?.type === 'block_quote' ? quote.children[0] : undefined
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  paragraph.children = [
    { type: 'code', value: 'c\n| d', dir: 'rtl' }, { type: 'image', src: 'u', alt: 'a\n\nb' },
  ]
  expect(writeWithDiagnostics(tree).diagnostics.map(entry => entry.path)).toContain('/children/0/children/0/children/1')
  expect(() => write(tree)).toThrow(CarveWriteError)
})

it('stops comparing inline positions after a split text block', () => {
  const tree = parse('> a\n>\n> `z`x')
  const quote = tree.children[0]
  if (quote?.type !== 'block_quote') throw new Error('Expected a quote')
  const [first, second] = quote.children
  if (first?.type !== 'paragraph' || second?.type !== 'paragraph') throw new Error('Expected paragraphs')
  first.children = [{ type: 'text', value: 'a\n\nb' }]
  second.children[1] = { type: 'text', value: 'x\ny' }
  expect(writeWithDiagnostics(tree).diagnostics.map(entry => entry.path)).not.toContain('/children/0/children/1/children/0')
})

it('keeps the final alt line bare when the following text pipe takes the escape', () => {
  const source = '![a\n| q |](u)\\|\n'
  expect(writeWithDiagnostics(parse(source))).toEqual({ source, diagnostics: [] })
})
