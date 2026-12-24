import { describe, expect, it } from 'vitest'
import type { Node } from '../src/ast.ts'
import { parse } from '../src/api.ts'
import { escapedLike, foldsTo } from '../src/write-inline-links.ts'
import { foldLabel } from '../src/ast-attributes.ts'
import { writeTree } from '../src/write.ts'

const LINE = '^[[^[^[]][]^[\\][\\^a](u)\\^[a]\n'

/** How often one write of the tree of `source` reads the text `z`. */
function readsOfInnermostText(source: string): number {
  const document = parse(source)
  let reads = 0
  const watch = (node: Node): void => {
    if (node.type === 'text' && node.value === 'z') {
      Object.defineProperty(node, 'value', { enumerable: true, get: () => { reads++; return 'z' } })
    }
    if ('children' in node) node.children.forEach(watch)
  }
  watch(document)
  expect(writeTree(document, undefined).diagnostics).toEqual([])
  return reads
}

describe('carve#8647: a comparison spells each nested link once', () => {
  it.each([
    ['collapsed references', '][]'],
    ['inline links', '](u)'],
  ])('does not write the content of nested %s once per level', (_name, closer) => {
    const nest = (depth: number): string => `${LINE}${'['.repeat(depth)}z${closer.repeat(depth)}\n${LINE}`
    // Written once per level by each check, forty levels take 2.6 times the reads of ten.
    expect(readsOfInnermostText(nest(40))).toBeLessThan(1.3 * readsOfInnermostText(nest(10)))
  })

  it('gives a paragraph of nested collapsed references back', () => {
    const document = parse(LINE.repeat(12))
    const { source, diagnostics } = writeTree(document, undefined)
    expect(diagnostics).toEqual([])
    expect(parse(source)).toMatchObject({ children: [{ type: 'paragraph' }] })
    expect(writeTree(parse(source), undefined).source).toBe(source)
  })
})

describe('C2-W-075, C2-I-079: the label of a reference against its key', () => {
  it('compares as the folded label does', () => {
    const texts = ['', ' ', 'a', ' a', 'a ', 'a  b', 'a\tb', 'a\n b', '  a \n\t b  ', 'ä b', 'a\u00a0b', 'ab', 'a b c', 'a b ']
    for (const text of texts) for (const key of texts) expect([text, key, foldsTo(text, key)]).toEqual([text, key, foldLabel(text) === key])
  })

  it.each([
    ['a [b', 'a \\[b', 'a \\[b'],
    ['a \\[b', 'a [b', 'a [b'],
    ['a\n \\^b]', 'a ^b\\]', 'a\n ^b\\]'],
    ['a [b', 'a [c', null],
    ['a', 'a b', null],
  ])('spells %j for the key %j', (content, key, spelled) => {
    expect(escapedLike(content, key)).toBe(spelled)
  })
})
