import { expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { createWriter } from '../src/write-state.ts'
import { WORK_FLOOR } from '../src/write-repair-state.ts'
import { finishWriterLint } from '../src/write-repair-group.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'

function paragraph(children: Inline[]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
}

it('keeps literal brackets from flattened children inside their span (#6692)', () => {
  for (const [value, written] of [['z]', 'z\\]'], ['[z]', '\\[z]']] as const) {
    const doc = paragraph([{ type: 'strong', children: [{ type: 'text', value: 'c' }, { type: 'span', children: [
      { type: 'text', value: 'd\\' }, { type: 'small_caps', children: [{ type: 'text', value }] },
    ] }] }])
    const result = writeWithDiagnostics(doc)
    expect(result.source).toBe('*c[d\\' + written + ']{}*\n')
    expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/1/children/1'])
  }
})

it('reports only the flattened wrapper when nested pairs survive (carve#8417)', () => {
  for (const type of ['highlight', 'strike'] as const) {
    const doc = paragraph([{ type: 'small_caps', children: [{ type: 'text', value: 'a' }, {
      type: 'underline', children: [{ type: 'text', value: 'a' }, {
        type, children: [{ type: 'text', value: '/' }, {
          type: 'underline', children: [{ type: 'text', value: '/' }, { type: 'code', value: 'x' }],
        }],
      }],
    }] }])
    const result = writeWithDiagnostics(doc)
    const mark = type === 'highlight' ? '=' : '~'
    expect(result.source).toBe('a{_a{' + mark + '\\/{_\\/`x`_}' + mark + '}_}\n')
    expect(result.diagnostics.map(d => [d.code, d.path])).toEqual([['structure-unspellable', '/children/0/children/0']])
  }
})

it('escapes the text of a label that loses its wrapper as without the wrapper (carve#8612)', () => {
  for (const [value, escaped] of [
    ['{k="]"}', '\\{k=\\"\\]\\"}\\]'], ["{k='['}", "\\{k=\\'[\\'}]"], ['{k="["}', '\\{k=\\"[\\"}]'],
  ] as const) {
    for (const tail of ['', ']']) {
      const doc = paragraph([{ type: 'link', href: 'u', children: [
        { type: 'small_caps', children: [{ type: 'text', value: value + tail }] },
      ] }])
      const result = writeWithDiagnostics(doc)
      expect(result.source).toBe('[' + (tail ? escaped : value) + '](u)\n')
      expect(result.diagnostics.map(d => d.code)).toEqual(['structure-unspellable'])
    }
  }
})

it('continues a word across an omitted pair', () => {
  for (const type of ['strong', 'emphasis', 'underline', 'highlight', 'strike'] as const) {
    const doc = paragraph([{ type: 'text', value: 'a' }, { type, children: [] }, { type: 'text', value: '_x_' }])
    expect(writeWithDiagnostics(doc).source).toBe('a_x_\n')
  }
})

it('refuses the next lint readback when only the initial parse fits', () => {
  const w = createWriter(null, false)
  const doc = paragraph([{ type: 'text', value: '_x_' }])
  w.lines = ['_x_']
  w.work.spent = WORK_FLOOR - 5
  finishWriterLint(w, doc.children, true, 1, w.work.chars)
  expect(w.lines).toEqual(['_x_'])
  expect(w.parses).toBe(1)
  expect(w.losses.entries.map(d => d.code)).toEqual(['writer-refused'])
})

it('distinguishes a quoted bracket from an unfinished attribute in note content', () => {
  const link = paragraph([{ type: 'text', value: '{k="^["}' }, { type: 'code', value: 'c' },
    { type: 'link', href: 'u', children: [{ type: 'text', value: '^' }] }])
  expect(writeWithDiagnostics(link)).toEqual({ source: '{k="^["}`c`[\\^](u)\n', diagnostics: [] })
  const note = paragraph([{ type: 'inline_footnote', children: [
    { type: 'small_caps', children: [{ type: 'text', value: '{"[[[' }] },
  ] }])
  expect(writeWithDiagnostics(note).source).toBe('^[{\\"\\[\\[\\[]\n')
})

it('leaves out the attributes of a flattened inline extension', () => {
  const name = 'test.box'
  const doc = paragraph([{ type: 'inline_extension', name, version: '1', children: [],
    fallback: [{ type: 'text', value: '*' }], attrs: { classes: ['c'] } }, { type: 'text', value: '*x**' }])
  doc.extensions = [{ name, version: '1', required: false, slots: [] }]
  expect(writeWithDiagnostics(doc).source).toBe('\\*\\*x**\n')
})

it('matches intact quoted attributes across lost wrappers and automatic backslash escapes', () => {
  const caps = (value: string): Inline => ({ type: 'small_caps', children: [{ type: 'text', value }] })
  const link = (children: Inline[]) => writeWithDiagnostics(paragraph([{ type: 'link', href: 'u', children }])).source
  expect(link([{ type: 'text', value: '{k="' }, caps(']'), { type: 'text', value: '"}' }])).toBe('[{k="]"}](u)\n')
  expect(link([caps('\\{k="]"}')])).toBe('[\\\\{k="]"}](u)\n')
})

it('uses the preceding emitted brace when an empty pair vanishes', () => {
  const doc = paragraph([{ type: 'strong', children: [
    { type: 'text', value: '{' }, { type: 'underline', children: [] }, { type: 'text', value: '*x' },
  ] }])
  expect(writeWithDiagnostics(doc).source).toBe('*{*x*\n')
})

it('keeps the nested caret decision independent of a following link', () => {
  for (const tail of ['', ' [\\^]()']) expect(format('^[*[\\^]()*' + tail)).toBe('^[*[^]()*' + tail + '\n')
})

it('preserves flattened line starts and skips marks that became markup', () => {
  for (const value of ['^ text **x**', '*a* **b** <i>']) {
    const doc = paragraph([{ type: 'small_caps', children: [{ type: 'text', value }] }])
    const result = writeWithDiagnostics(doc)
    expect(format(result.source)).toBe(result.source)
  }
})

it('scans note openers in emitted text runs', () => {
  const doc = paragraph([{ type: 'text', value: '{k="' }, { type: 'text', value: '^["}' },
    { type: 'code', value: 'c' }, { type: 'link', href: 'u', children: [{ type: 'text', value: '^' }] }])
  expect(writeWithDiagnostics(doc).diagnostics).toEqual([])
  for (const source of ['^[*a [^]() b*', '^*[a* [\\^]()', '*{k=^[}* [\\^]()']) {
    expect(format(source)).toBe(source + '\n')
  }
})

it('uses the following text leaf for the opening mark boundary', () => {
  const doc = paragraph([{ type: 'strong', children: [
    { type: 'code', value: 'c' }, { type: 'text', value: '*' }, { type: 'text', value: 'x' },
  ] }])
  expect(writeWithDiagnostics(doc).source).toBe('{*`c`*x*}\n')
})

it('matches only text marks when code precedes a lost wrapper', () => {
  const doc = paragraph([{ type: 'code', value: '<' },
    { type: 'small_caps', children: [{ type: 'text', value: ' <b> < 1' }] }])
  expect(writeWithDiagnostics(doc).source).toBe('`<` \\<b> < 1\n')
})

it('reconsiders caret and bracket decisions when their preceding opener is escaped', () => {
  const link = paragraph([{ type: 'text', value: '^[[^] ' },
    { type: 'link', href: 'u', children: [{ type: 'text', value: '^' }] }])
  const note = paragraph([{ type: 'inline_footnote', children: [
    { type: 'strong', children: [{ type: 'text', value: ']' }] }, { type: 'text', value: '{k="]\\\\"}' },
  ] }])
  for (const doc of [link, note]) expect(writeWithDiagnostics(doc).diagnostics).toEqual([])
})

it('escapes an autolink and HTML in one flattened text leaf', () => {
  const doc = paragraph([{ type: 'small_caps', children: [{ type: 'text', value: '<x:y> 1 < 2 <b>' }] }])
  expect(writeWithDiagnostics(doc).source).toBe('\\<x:y> 1 \\< 2 \\<b>\n')
})

it('rechecks a bracket after an attribute would attach to a nested link', () => {
  const doc = paragraph([{ type: 'link', href: 'u', children: [
    { type: 'text', value: '{a="]"}]' }, { type: 'link', href: 'u', children: [{ type: 'text', value: 'a' }] },
    { type: 'text', value: '{k="\\"]"}' },
  ] }])
  const result = writeWithDiagnostics(doc)
  expect(result.diagnostics).toEqual([])
  expect(format(result.source)).toBe(result.source)
})
