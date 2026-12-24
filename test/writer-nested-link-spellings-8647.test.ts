import { describe, expect, it } from 'vitest'
import type { LinkNode, Node } from '../src/ast.ts'
import { parse } from '../src/api.ts'
import { escapedLike, foldsTo } from '../src/write-inline-links.ts'
import { foldLabel } from '../src/ast-attributes.ts'
import { setEscapes, spelledLink, withLinkSpellings } from '../src/write-link-spellings.ts'
import { parseChunk } from '../src/write-readback.ts'
import { createWriter } from '../src/write-state.ts'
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

describe('the link spellings one comparison keeps', () => {
  const link: LinkNode = { type: 'link', href: 'u', children: [] }

  /** How many of two requests for the same link write it. */
  function writes(during: (w: ReturnType<typeof createWriter>) => void, spelled = '[](u)'): number {
    const w = createWriter(null, false)
    let count = 0
    const write = (): string => {
      count++
      during(w)
      return spelled
    }
    withLinkSpellings(w, null, () => {
      spelledLink(w, link, 0, write)
      expect(spelledLink(w, link, 0, write)).toBe(spelled)
    })
    expect(w.linkSpellings).toBeNull()
    return count
  }

  it('keeps a link that changed nothing', () => {
    expect(writes(() => {})).toBe(1)
  })

  it('writes a link again that placed an escape', () => {
    expect(writes((w) => setEscapes(w, { type: 'text', value: '^' }, [0]))).toBe(2)
  })

  it('C2-W-133: writes a link again that asked for a parse, also for a kept one', () => {
    expect(writes((w) => { parseChunk(w, 'a\n') })).toBe(2)
  })

  it('keeps no more than its bound, counted over the comparison around it', () => {
    const half = 'a'.repeat(3 << 20)
    expect(writes(() => {}, 'a'.repeat(5 << 20))).toBe(2)
    const [outer, inner] = [createWriter(null, false), createWriter(null, false)]
    let count = 0
    const write = (): string => {
      count++
      return half
    }
    withLinkSpellings(outer, null, () => {
      spelledLink(outer, link, 0, write)
      withLinkSpellings(inner, outer.linkSpellings, () => {
        spelledLink(inner, link, 0, write)
        spelledLink(inner, link, 0, write)
      })
    })
    expect(count).toBe(3)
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
