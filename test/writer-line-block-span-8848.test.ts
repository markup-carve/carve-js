// C2-A-069, C2-W-117: a span with a line feed in a line block takes the marks around it, which are reported too (carve#8848, carve#8855).
import { describe, expect, it } from 'vitest'
import type { Block, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const code: Inline = { type: 'code', value: 'a\nb' }

/** The source of a line block with one line, and its losses with the paths below the line. */
function write(...children: Inline[]): [string, string[]] {
  const block: Block = { type: 'line_block', children: [{ type: 'line', children }] }
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block] })
  return [source, diagnostics.map(({ code, path }) => `${code} ${path!.replace('/children/0/children/0', '')}`)]
}
const lost = (...paths: string[]): string[] => paths.map((path) => `structure-unspellable ${path}`)

describe('a span with a line feed in a line block', () => {
  it.each([
    ['code', code, '`a\nb`'],
    ['a literal', { type: 'literal_inline', value: 'a\nb' }, '!`a\nb`'],
    ['raw text', { type: 'raw_inline', format: 'html', value: 'a\nb' }, '`a\nb`{=html}'],
    ['a comment', { type: 'comment', form: 'braced', value: 'a\nb' }, '{% a\nb %}'],
  ] satisfies [string, Inline, string][])('loses the emphasis around %s', (_, span, source) => {
    expect(write({ type: 'emphasis', children: [span] })).toEqual([`::: |\n/${source}/\n:::\n`, lost('/children/0', '/children/0/children/0')])
  })

  it('loses each of two pairs, and no small caps', () => {
    const strong: Inline = { type: 'strong', children: [{ type: 'emphasis', children: [text('x '), code] }] }
    expect(write(strong)).toEqual(['::: |\n*/x `a\nb`/*\n:::\n', lost('/children/0', '/children/0/children/0', '/children/0/children/0/children/1')])
  })

  it('loses a link around it', () => {
    expect(write({ type: 'link', href: 'u', children: [code] } as Inline)[1]).toEqual(lost('/children/0', '/children/0/children/0'))
  })

  it('loses two pairs around a literal over a blank line', () => {
    const strong: Inline = { type: 'strong', children: [{ type: 'emphasis', children: [{ type: 'literal_inline', value: 'a\n\nb' }] }] }
    expect(write(strong)).toEqual(['::: |\n*/!`a\n\nb`/*\n:::\n', lost('/children/0', '/children/0/children/0', '/children/0/children/0/children/0')])
  })

  it.each(['base', 'annotation'] as const)('loses the emphasis in the %s of a ruby', (slot) => {
    const held: Inline[] = [{ type: 'emphasis', children: [{ type: 'literal_inline', value: 'a\n\nb' }] }]
    const pair = { type: 'ruby_pair', base: [text('z')], annotation: [text('z')], [slot]: held }
    const place = `/children/0/pairs/0/${slot}/0`
    expect(write({ type: 'ruby', pairs: [pair] } as Inline)[1]).toEqual(lost('/children/0', place, `${place}/children/0`))
  })

  it('loses a span over a fence once', () => {
    const [, losses] = write({ type: 'emphasis', children: [{ type: 'literal_inline', value: 'a\n:::\nb' }] })
    expect(losses).toEqual(lost('/children/0', '/children/0/children/0'))
  })

  it.each(['c\nd', 'c\n\nd'])('loses the emphasis around math: %j', (value) => {
    expect(write({ type: 'emphasis', children: [{ type: 'math', display: false, value }] })).toEqual(
      [`::: |\n/$\`${value}\`/\n:::\n`, lost('/children/0', '/children/0/children/0')])
  })

  it.each(['c\nd', 'c\n\nd'])('loses math alone without a mark: %j', (value) => {
    expect(write(text('x '), { type: 'math', display: true, value })[1]).toEqual(lost('/children/1'))
  })

  it.each(['code', 'math'] as const)('keeps a link behind a fence in a %s span, which ends the line block', (type) => {
    const span: Inline = type === 'code' ? { type, value: 'a\n:::\nb' } : { type, display: false, value: 'a\n:::\nb' }
    const link: Inline = { type: 'link', href: 'u', children: [text('x')] }
    expect(write({ type: 'emphasis', children: [span, text('q '), link] })[1]).toEqual(lost('/children/0', '/children/0/children/0'))
  })

  it('loses a span whose marks pair with those of the math before it', () => {
    const math: Inline = { type: 'math', display: false, value: 'c\nd' }
    expect(write({ type: 'strong', children: [math, math, { type: 'code', value: 'm' }] })[1]).toEqual(
      lost('/children/0', '/children/0/children/0', '/children/0/children/1', '/children/0/children/2'))
  })

  it('keeps the emphasis around math in a paragraph', () => {
    const block: Block = { type: 'paragraph', children: [{ type: 'emphasis', children: [{ type: 'math', display: false, value: 'c\nd' }] }] }
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block] })
    expect([source, diagnostics]).toEqual(['/$`c\nd`/\n', []])
  })

  it('loses the span alone without a mark', () => {
    expect(write(text('x '), code)).toEqual(['::: |\nx `a\nb`\n:::\n', lost('/children/1')])
  })

  it('keeps the emphasis around a span whose blank line is joined', () => {
    expect(write({ type: 'emphasis', children: [{ type: 'code', value: 'a\n\nb' }] })).toEqual(
      ['::: |\n/`a  b`/\n:::\n', ['field-unspellable /children/0/children/0/value']])
  })
})

it('reports no emphasis of a line block in a caption, which is written as its text', () => {
  const block: Block = { type: 'line_block', children: [{ type: 'line', children: [{ type: 'emphasis', children: [text('a'), { type: 'soft_break' }, text('b')] }] }] }
  const image: Block = { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'u', alt: 'x' }], caption: { type: 'caption', children: [block] } }
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [image] })
  expect(source).toBe('![x](u)\n^ /a\n  b/\n')
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/caption/children/0', '/children/0/caption/children/0/children/0'])
})
