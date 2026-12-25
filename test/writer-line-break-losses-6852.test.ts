// carve-js#6852: which breaks and texts of a line block are reported as lost (C2-W-117, C2-W-124).
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const ruby = (base: Inline[], annotation: Inline[]): Inline => ({ type: 'ruby', pairs: [{ type: 'ruby_pair', base, annotation }] })

/** The written lines, and the places of the losses below the line block. */
function write(...lines: Inline[][]): [string, string[]] {
  const document: DocumentNode = {
    type: 'document', astVersion: '3.0',
    children: [{ type: 'line_block', children: lines.map((children) => ({ type: 'line', children })) }],
  }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source.slice('::: |\n'.length, -'\n:::\n'.length), diagnostics.map(({ code, path = '' }) =>
    `${code === 'structure-unspellable' ? 's' : 'f'} ${path.replace('/children/0/children/', '').replaceAll('/children/', '.')}`)]
}

describe('a mark over several lines', () => {
  it('leaves a line with a text equal to one of its own alone', () => {
    const crossed = strong(text('a'), soft, text('b'), soft, text('c'))
    const lost = ['s 0.0', 's 0.0.1', 's 0.0.3']
    for (const value of ['a', 'b', 'c']) expect(write([crossed], [text(value)])).toEqual([`*a\nb\nc*\n${value}`, lost])
    expect(write([text('c')], [crossed], [text('c')])[1]).toEqual(['s 1.0', 's 1.0.1', 's 1.0.3'])
  })

  it('does not hide a changed text behind an equal one that it leaves on a line', () => {
    const comment: Inline = { type: 'comment', form: 'line', value: 'k' }
    expect(write([strong(text('a'), soft, text('b'), soft, text('c'))], [comment, text('b')])[1]).toContain('s 1.0')
  })
})

it('compares whole blocks where the lines of a value and a dropped break cancel out', () => {
  const code: Inline = { type: 'code', value: 'u\nv' }
  const losses = write([strong(text('a'), hard, text('b'))], [caps(text('a'), hard)], [text('q')], [code])[1]
  expect(losses.filter((loss) => loss.includes(' 2'))).toEqual([])
})

describe('a hard break in a node without marks', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['small caps', [caps(text('a'), hard, text('b'))], 'a\nb', ['s 0.0', 's 0.0.1']],
    ['nested small caps', [caps(caps(text('a')), hard, text('b'))], 'a\nb', ['s 0.0', 's 0.0.0', 's 0.0.1']],
    ['a mark in front', [caps(strong(text('a')), hard, text('b'))], '*a*\nb', ['s 0.0', 's 0.0.1']],
    ['the end of small caps', [caps(text('a'), hard), text('b')], 'a\nb', ['s 0.0', 's 0.0.1']],
    ['a ruby base', [ruby([text('a'), hard, text('b')], [text('c')])], 'a\nb(c)', ['s 0.0', 's 0.0/pairs/0/base/1']],
    ['a ruby annotation', [ruby([text('a')], [text('b'), hard, text('c')])], 'a(b\nc)', ['s 0.0', 's 0.0/pairs/0/annotation/1']],
  ])('is reported in %s', (_, line, source, losses) => {
    expect(write(line)).toEqual([source, losses])
  })

  it('is no loss where it keeps its backslash', () => {
    expect(write([caps(text('a '), hard, text('b'))])).toEqual(['a \\\nb', ['s 0.0']])
    expect(write([caps(hard, text('b'))])).toEqual(['\\\nb', ['s 0.0']])
    expect(write([caps(text('a'), hard, hard, text('b'))])).toEqual(['a\n\\\nb', ['s 0.0', 's 0.0.1']])
    expect(write([caps(text('a'), hard, hard)])).toEqual(['a\n\\', ['s 0.0', 's 0.0.1']])
    expect(write([ruby([text('a')], [hard, text('b')])])).toEqual(['a(\\\nb)', ['s 0.0']])
  })
})

describe('a hard break in a line', () => {
  it('is reported itself, not the text behind it', () => {
    expect(write([strong(text('q')), hard, text('b')])).toEqual(['*q*\nb', ['s 0.1']])
    expect(write([caps(text('q')), hard, text('b')])).toEqual(['q\nb', ['s 0.0', 's 0.1']])
    expect(write([text('a'), hard, hard])).toEqual(['a\n\\', ['s 0.1']])
    expect(write([{ type: 'comment', form: 'braced', value: 'k' }, hard, text('b')])[1]).toContain('s 0.1')
  })

  it('stays the end of its line in front of breaks and texts that are not written', () => {
    expect(write([text('a'), hard, soft])).toEqual(['a\\', ['s 0.2']])
    expect(write([text('a'), hard, hard, soft])).toEqual(['a\n\\', ['s 0.1', 's 0.3']])
    expect(write([strong(text('a')), hard, text('')])[0]).toBe('*a*\\')
  })

  it('keeps its backslash where only an unwritten node stands between it and a blank', () => {
    const [source, losses] = write([text('a '), strong(), hard, text('b')])
    expect(source).toBe('a \\\nb')
    expect(losses).not.toContain('s 0.2')
  })
})
