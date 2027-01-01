// C2-W-088: the numbers of the constructs alone settle a source only where no text or reference can stand for one of them.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { holdsNoOther } from '../src/write-live-count.ts'

const documentOf = (...children: Inline[]): DocumentNode =>
  ({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children } satisfies Block] })
const text = (value: string): Inline => ({ type: 'text', value })
const strong: Inline = { type: 'strong', children: [text('b')] }
const link: Inline = { type: 'link', href: '/u', children: [text('l')] }
const styled: Inline = { type: 'span', attrs: { classes: ['k'] }, children: [text('s')] }
const reference: Inline = { type: 'link', key: 'r', refForm: 'full', children: [text('l')] }
const emptyCode: Inline = { type: 'code', value: '', attrs: { classes: ['k'] } }
const extension: Inline = { type: 'inline_extension', name: 'x', children: [text('y')] }

describe('a source that the numbers settle', () => {
  it.each<[string, Inline[], Inline[]]>([
    ['the same nodes', [strong, text('~x~'), link, styled], [strong, text('~x~'), link, styled]],
    ['a node of the tree less', [strong, link], [link]],
    ['a text with signs beside plain nodes', [strong, text('<b> {.k} [l](/u)')], [strong, text('<b> {.k} [l](/u)')]],
  ])('%s', (_name, tree, read) => {
    expect(holdsNoOther(documentOf(...tree), documentOf(...read))).toBe(true)
  })
})

describe('a source that is compared by its letters', () => {
  it.each<[string, Inline[], Inline[]]>([
    ['a node more', [strong], [strong, strong]],
    ['another node', [strong], [{ type: 'emphasis', children: [text('b')] }]],
    ['another target', [link], [{ ...link, href: '/v' } as Inline]],
    ['a link that a text can spell', [link, text('[l](/u)')], [link]],
    ['attributes that a text can spell', [styled, text('{.k}')], [styled]],
    ['attributes that an empty span leaves as a text', [styled, emptyCode], [styled]],
    ['a raw format that a text can spell', [{ type: 'raw_inline', format: 'html', value: 'x' }, text('`x`{=html}')],
      [{ type: 'raw_inline', format: 'html', value: 'x' }]],
    ['a reference', [reference], [reference]],
    ['an extension in the tree', [extension], []],
    ['an extension in the source', [], [extension]],
  ])('%s', (_name, tree, read) => {
    expect(holdsNoOther(documentOf(...tree), documentOf(...read))).toBe(false)
  })
})
