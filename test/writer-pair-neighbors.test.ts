// C2-W-069 with C2-I-026: a pair takes the form that its content and its neighbors need as they are written, also beside a loss.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { format, parse, writeWithDiagnostics } from '../src/index.ts'
import { expectBuiltInputScansLinearly, perfIt } from './helpers/scaling.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const emphasis = (...children: Inline[]): Inline => ({ type: 'emphasis', children })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const own = (fallback: Inline[], fields: object = {}): Inline =>
  ({ type: 'inline_extension', name: 'ex.own', version: '1', children: [], fallback, ...fields })
const x: Inline = { type: 'comment', form: 'braced', value: 'x' }
const soft: Inline = { type: 'soft_break' }

function written(...paragraphs: Inline[][]): [source: string, ...losses: string[]] {
  const children = paragraphs.map((inlines): Block => ({ type: 'paragraph', children: inlines }))
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children,
    extensions: usedExtensions([{ name: 'ex.own', version: '1', required: false, slots: [] }], children) }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, ...diagnostics.map(({ code, path }) => `${code.replace('-unspellable', '')} ${path}`)]
}

describe('a braced comment between a pair and its neighbor (carve#8564)', () => {
  it('braces the pair beside a letter, whatever else is lost', () => {
    expect(written([text('D'), x, strong(text('b'))])).toEqual(['D{% x %}{*b*}\n'])
    expect(written([text('D'), x, strong(text('b')), text(' '), caps(text('c'))]))
      .toEqual(['D{% x %}{*b*} c\n', 'structure /children/0/children/4'])
    expect(written([strong(text('b')), x, text('D')], [strong()]))
      .toEqual(['{*b*}{% x %}D\n', 'structure /children/1/children/0'])
    expect(written([emphasis(text('b')), x, x, text('D')], [strong()])[0]).toBe('{/b/}{% x %}{% x %}D\n')
  })

  it('keeps the pair bare where the comment stands before a space, a mark or nothing', () => {
    const lost = [caps(text('c'))]
    expect(written([text('D '), x, strong(text('b')), x, text('.')], lost)[0]).toBe('D {% x %}*b*{% x %}.\n\nc\n')
    expect(written([text('*'), x, strong(text('b'))], lost)[0]).toBe('*{% x %}*b*\n\nc\n')
    expect(written([x, strong(text('b')), x], lost)[0]).toBe('{% x %}*b*{% x %}\n\nc\n')
  })
})

describe('the written edge of the content (carve#8416)', () => {
  it.each<[string, Inline[], string]>([
    ['a break in small caps', [text('c'), caps(soft)], '{*c\n*}'],
    ['a break in nested small caps', [text('c'), caps(caps(soft))], '{*c\n*}'],
    ['a break in a fallback', [text('c'), own([soft])], '{*c\n*}'],
    ['a space in small caps', [caps(text(' c'))], '{* c*}'],
    ['a space behind a comment', [x, caps(text(' c'))], '{*{% x %} c*}'],
    ['a space before a comment', [caps(text('c ')), x], '{*c {% x %}*}'],
  ])('braces %s', (_name, content, source) => {
    for (const [before, start] of [['a\\', 'a\\\\'], ['a ', 'a ']] as const) {
      const [got, ...losses] = written([text(before), strong(...content)])
      expect(got).toBe(`${start}${source}\n`)
      expect(losses.every((loss) => loss.startsWith('structure /children/0/children/1/children/'))).toBe(true)
    }
  })

  it('gives a pair inside a flattened node the characters around that node', () => {
    for (const wrap of [caps, (...children: Inline[]) => caps(caps(...children)), (...children: Inline[]) => own(children)]) {
      expect(written([text('D'), wrap(strong(text('b')))])[0]).toBe('D{*b*}\n')
      expect(written([wrap(strong(text('b')), x), text('D')])[0]).toBe('{*b*}{% x %}D\n')
      expect(written([wrap(strong(text('b'))), text(' D')])[0]).toBe('*b* D\n')
    }
  })

  it('reports a pair before a joining character inside a flattened node (C2-I-050)', () => {
    expect(written([caps(strong(text('\u0301b')))]))
      .toEqual(['{*\u0301b*}\n', 'structure /children/0/children/0', 'structure /children/0/children/0/children/0'])
  })
})

describe('an extension without a source (carve-js#6745)', () => {
  const attributed = (fallback: Inline[]): Inline => own(fallback, { attrs: { classes: ['k'] } })

  it('leaves its attributes out with it', () => {
    expect(written([{ type: 'code', value: 'c' }, attributed([])])).toEqual(['`c`\n', 'structure /children/0/children/1'])
    expect(written([attributed([text('b')])])).toEqual(['b\n', 'structure /children/0/children/0'])
  })
})

it('ends the output with one line ending behind a paragraph that writes nothing (C2-W-022)', () => {
  expect(written([text('a')], [strong()], [caps()])[0]).toBe('a\n')
})

describe('an image with percent signs in a label (carve-js#6763)', () => {
  it.each([
    ['no spelling reads back where the signs cut the label', '![[^ %% ] [{#x}] #}](u)\n'],
    ['the written paragraph is longer than the source', `${'x ![ %%]\n'.repeat(40)}x ![a [^ %% b] c][]\n`],
  ])('keeps it where %s', (_name, source) => {
    const tree = parse(source, { positions: false })
    const { source: result, diagnostics } = writeWithDiagnostics(tree)
    expect(diagnostics).toEqual([])
    expect(parse(result, { positions: false }).children).toEqual(tree.children)
    expect(format(result)).toBe(result)
  })
})

it('keeps a braced span with a comment before a joining character (C2-I-050)', () => {
  for (const source of ['{*{% x %}\u0301b*}\n', '{_{% x %}\u0301b_}\n']) {
    const { source: result, diagnostics } = writeWithDiagnostics(parse(source))
    expect([result, diagnostics]).toEqual([source, []])
  }
})

it('takes nothing from a ruby without pairs into the next paragraph', () => {
  expect(written([text('x'), { type: 'ruby', pairs: [] }], [strong(text('b'))])[0]).toBe('x\n\n*b*\n')
})

perfIt('looks ahead only for a pair, so a run of empty nodes stays linear', () => {
  expectBuiltInputScansLinearly((run) => { written([text('x'), ...Array.from(run, () => caps())]) }, (count) => '.'.repeat(count),
    { label: 'empty nodes', smallRepeats: 1000, largeRepeats: 4000 })
}, 60_000)
