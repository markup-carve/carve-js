import type { Node } from '../src/ast.ts'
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
    for (const alt of ['a\n| q |\nb', 'a\n\nb', 'a\n***\nb']) {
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
  paragraph.children = [{ type: 'code', value: 'c\n| d' }, { type: 'image', src: 'u', alt: 'a\n| q |\nb' }]
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'structure-unspellable', path: '/children/0/children/0/children/1' },
  ])
})
