// carve-js#6879: the parser and the writer skip work that an ordinary file does not need. Each case pins a result that a
// skipped step must not change, and the counts fail where a search runs over the rest of the source again.
import { describe, expect, it, vi } from 'vitest'
import { formatWithDiagnostics, parse, parseWithLayout, type DocumentNode, type Node } from '../src/index.ts'
import { ByteCursor, isAscii, utf8Length } from '../src/positions.ts'
import { sourceLines } from '../src/lint-source.ts'
import { childNodes } from '../src/ast.ts'

/** Every position of the tree as `type startOffset-endOffset startLine:startColumn-endLine:endColumn`. */
function places(tree: DocumentNode): string[] {
  const found: string[] = []
  const visit = (node: Node): void => {
    const pos = node.pos
    if (pos !== undefined) {
      found.push(`${node.type} ${pos.startOffset}-${pos.endOffset} ${pos.startLine}:${pos.startColumn}-${pos.endLine}:${pos.endColumn}`)
    }
    childNodes(node).forEach(visit)
  }
  visit(tree)
  return found
}

describe('C2-A-140: byte positions of ASCII and other sources', () => {
  it('counts bytes on the lines behind a character of more bytes', () => {
    expect(places(parse('é *b*\n\n*c* 😀 d\n'))).toEqual([
      'paragraph 0-6 1:1-1:6', 'text 0-3 1:1-1:3', 'strong 3-6 1:3-1:6', 'text 4-5 1:4-1:5',
      'paragraph 8-18 3:1-3:8', 'strong 8-11 3:1-3:4', 'text 9-10 3:2-3:3', 'text 11-18 3:4-3:8',
    ])
  })

  it('places an ASCII source like the same source behind a character of two bytes', () => {
    const source = '= T\n\na *b*\n/c/ `d`\n\n- e\n- [f](g)\n'
    const plain = places(parse(source))
    const behind = places(parse(`é\n\n${source}`)).slice(2)
    const moved = plain.map((place) => place.replace(/ (\d+)-(\d+) (\d+):(\d+)-(\d+):/u,
      (_all, from, to, line, column, end) => ` ${+from + 4}-${+to + 4} ${+line + 2}:${column}-${+end + 2}:`))
    expect(behind).toEqual(moved)
  })

  it('C2-I-098: counts the bytes of a byte input whose length is that of its text', () => {
    const bytes = Uint8Array.of(97, 0xff, 32, 42, 98, 42, 10)
    expect(places(parse(bytes)).slice(1)).toEqual(['text 0-3 1:1-1:4', 'strong 3-6 1:4-1:7', 'text 4-5 1:5-1:6'])
    expect(places(parse('a\ufffd *b*\n')).slice(1)).toEqual(['text 0-5 1:1-1:4', 'strong 5-8 1:4-1:7', 'text 6-7 1:5-1:6'])
  })

  it.each(['', 'a', 'é', 'a\n😀b\n', '\ud800', 'x'.repeat(200), `${'x'.repeat(200)}é`,
    'x'.repeat(4096), 'x'.repeat(4097), `${'x'.repeat(4096)}é`, `${'x'.repeat(4095)}😀`, `${'x'.repeat(4095)}\ud800${'x'.repeat(9)}`])('counts the bytes of source %#', (source) => {
    const bytes = new TextEncoder().encode(source).length
    expect(utf8Length(source)).toBe(bytes)
    expect(isAscii(source)).toBe(bytes === source.length)
    const cursor = new ByteCursor(source)
    expect(cursor.stringOffset(bytes)).toBe(source.length)
    expect(cursor.stringOffset(bytes + 5)).toBe(source.length)
    expect(cursor.stringOffset(0)).toBe(0)
    expect(cursor.byteOffset(source.length)).toBe(bytes)
    const { bytes: byteOf, chars } = sourceLines(source)
    expect([byteOf[source.length], chars[bytes]]).toEqual([bytes, source.length])
  })
})

describe('the state of one content does not reach the next', () => {
  const alone = parse('![a^[b](u)] %% c\n').children[0]!
  // A note counts on from the notes before it.
  const bare = (node: Node): string => JSON.stringify(node, (key, value: unknown) => key === 'pos' || key === 'number' ? undefined : value)

  it.each([
    ['an open image', '![a ![b'],
    ['a comment in an alt', '![a %% b](u)'],
    ['a comment that hides the end of an alt', '^[![a %% b](u)\nc]'],
    ['a caret pair in an open note', '^[a ^[b] ![c](u)'],
    ['an alt over lines', '![a\nb %% c\nd](u) ^[e'],
    ['a link label with a comment', '[a %% b](u) ![c'],
    ['an open image in an open note', '^[![\n%%'],
  ])('%s', (_name, before) => {
    const [first, second] = parse(`${before}\n\n![a^[b](u)] %% c\n`).children
    expect(bare(second!)).toBe(bare(alone))
    expect(bare(parse(`${before}\n`).children[0]!)).toBe(bare(first!))
  })

  it('small documents of image, note and comment marks parse the same in either order', () => {
    const marks = ['![', '![', '^[', '^[', ']', '](u)', '%% ', 'a', '\n', '{%', '\\', ' ']
    let state = 5
    const next = (count: number): number => (state = (state * 48271) % 2147483647) % count
    const part = (): string => Array.from({ length: 2 + next(7) }, () => marks[next(marks.length)]).join('')
    const sources = Array.from({ length: 600 }, () => `${part()}\n\n${part()}\n`)
    const read = (source: string): string => JSON.stringify(parse(source))
    const forward = sources.map(read)
    expect([...sources].reverse().map(read).reverse()).toEqual(forward)
  })
})

it('a parse without options gives no caller a shared object', () => {
  const first = parseWithLayout('a\n')
  first.tree.children.length = 0
  first.layout.nodes.length = 0
  expect(parseWithLayout('a\n').tree.children).toHaveLength(1)
  expect(parseWithLayout('a\n').layout.nodes.length).toBeGreaterThan(0)
})

/** The characters that searches for the second line of an alt text run over while `source` is formatted. */
function searched(images: number): number {
  let source = ''
  for (let at = 0; at < images; at++) source += `- ^[![w${at}\n  k${at}[^ x][^y[x]]](u)\n`
  let read = 0
  const indexOf = String.prototype.indexOf
  const spy = vi.spyOn(String.prototype, 'indexOf').mockImplementation(function (this: string, needle: string, from = 0) {
    const place = indexOf.call(this, needle, from)
    if (/^k\d/u.test(needle)) read += (place < 0 ? this.length : place) - from
    return place
  })
  try {
    expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
  } finally {
    spy.mockRestore()
  }
  return read
}

it('C2-W-010: looks for a line of an alt text behind its quote marks, not in the rest of the source', () => {
  expect(searched(160)).toBeLessThanOrEqual(searched(20) * 10)
})
