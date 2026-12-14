import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

describe('Stage B writer repairs', () => {
  it('C2-W-088: a star before a nonbreaking space is not a potential opener (#6571)', () => {
    expect(format('*\\ \\*"*')).toBe('*\\ \\*"*\n')
  })

  it('C2-W-088: a quoted brace value keeps the backslash that shields its table pipe (#6721)', () => {
    const tree = parse('{table}\n```csv\n{k="a\\|b"} x\n```')
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('|= {k="a\\|b"} x |\n')
    expect(written.diagnostics).toEqual([])
    expect(treesEqual(parse(written.source), tree)).toBe(true)

    const longer = parse('{table}\n```csv\n{k="a\\\\\\|b"} x\n```')
    const longerWritten = writeWithDiagnostics(longer)
    expect(longerWritten.diagnostics).toEqual([])
    expect(treesEqual(parse(longerWritten.source), longer)).toBe(true)
  })

  it('C2-W-125: a text backtick before a code span leaves an unpaired later run bare (#5256)', () => {
    expect(format('a \\``x` `q')).toBe('a \\``x` `q\n')
  })

  it('C2-W-146: a caret behind the caption mark stays bare (#6167)', () => {
    expect(format('![x](i)\n^ \\^ a* \\*{#i} b* c')).toBe('![x](i)\n^ ^ a* \\*{#i} b* c\n')
  })

  it('C2-B-146: a leading break of a supplied caption cannot leave its mark alone (#7521)', () => {
    const tree = parse('> x')
    const quote = tree.children[0]
    if (quote?.type !== 'block_quote') throw new Error('expected a quote')
    quote.caption = { type: 'caption', children: [
      { type: 'paragraph', children: [{ type: 'soft_break' }, { type: 'text', value: 'a' }] },
    ] }
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('> x\n^ a\n')
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['structure-unspellable', '/children/0/caption/children/0/children/0'],
    ])

    quote.caption.children[0] = { type: 'paragraph', children: [{ type: 'soft_break', attrs: { id: 'b' } }] }
    const empty = writeWithDiagnostics(tree)
    expect(empty.source).toBe('> x\n')
    expect(empty.diagnostics.some(({ code }) => code === 'structure-unspellable')).toBe(true)

    for (const source of ['![x](i)', '```\nx\n```', '|= x |\n| y |']) {
      const sibling = parse(source)
      const host = sibling.children[0]
      if (host?.type !== 'paragraph' && host?.type !== 'code_block' && host?.type !== 'table') {
        throw new Error('expected a caption host')
      }
      host.caption = { type: 'caption', children: [
        { type: 'paragraph', children: [{ type: 'soft_break' }, { type: 'text', value: 'a' }] },
      ] }
      const result = writeWithDiagnostics(sibling)
      expect(result.source).toBe(`${source}\n^ a\n`)
      expect(result.diagnostics.map(({ code }) => code)).toEqual(['structure-unspellable'])
    }
  })

  it('C2-B-146, C2-W-088: caption content keeps escapes after a dropped soft break (#6595)', () => {
    const tree = parse('> x')
    const quote = tree.children[0]
    if (quote?.type !== 'block_quote') throw new Error('expected a quote')
    for (const [value, expected] of [['*a* b', '\\*a* b'], ['# x', '\\# x']] as const) {
      quote.caption = { type: 'caption', children: [
        { type: 'paragraph', children: [{ type: 'soft_break' }, { type: 'text', value }] },
      ] }
      const written = writeWithDiagnostics(tree)
      expect(written.source).toBe(`> x\n^ ${expected}\n`)
      expect(written.diagnostics.map(({ code }) => code)).toEqual(['structure-unspellable'])
    }
    quote.caption = { type: 'caption', children: [
      { type: 'paragraph', children: [{ type: 'hard_break' }, { type: 'text', value: 'a' }] },
    ] }
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('> x\n^ \\\n  a\n')
    expect(written.diagnostics).toEqual([])
    expect(treesEqual(parse(written.source), tree)).toBe(true)

    quote.caption.children[0] = { type: 'paragraph', children: [
      { type: 'hard_break' }, { type: 'soft_break' }, { type: 'text', value: 'a' },
    ] }
    const adjacent = writeWithDiagnostics(tree)
    expect(adjacent.source).toBe('> x\n^ \\\n  a\n')
    expect(adjacent.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['structure-unspellable', '/children/0/caption/children/0/children/1'],
    ])
  })

  it('C2-W-088: 1,000 caption text variants write like captions without the lost soft break (#6595)', () => {
    const hosts = ['> x', '![x](i)', '```\nx\n```', '|= x |\n| y |']
    const starts = ['*a* b', '# x', '/a/ b', '[x](y)', '`x`', '^ x', '- x', 'a *b*', 'a # b', 'a\\b']
    for (let at = 0; at < 1000; at++) {
      const source = hosts[at % hosts.length]!
      const tree = parse(source)
      const host = tree.children[0]!
      if (host.type !== 'block_quote' && host.type !== 'paragraph' && host.type !== 'code_block' && host.type !== 'table') {
        throw new Error('expected a caption host')
      }
      const value = `${starts[at % starts.length]} ${'x'.repeat(Math.floor(at / 40) + 1)}`
      host.caption = { type: 'caption', children: [
        { type: 'paragraph', children: [{ type: 'text', value }] },
      ] }
      const plain = writeWithDiagnostics(tree)
      expect(plain.diagnostics, `baseline variant ${at}`).toEqual([])
      expect(treesEqual(parse(plain.source), tree), `baseline variant ${at}`).toBe(true)
      host.caption.children[0] = { type: 'paragraph', children: [{ type: 'soft_break' }, { type: 'text', value }] }
      const withBreak = writeWithDiagnostics(tree)
      expect(withBreak.source, `variant ${at}`).toBe(plain.source)
      expect(withBreak.diagnostics.map(({ code }) => code), `variant ${at}`).toEqual(['structure-unspellable'])
    }
  })
})
