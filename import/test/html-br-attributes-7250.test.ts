import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// carve#7250 ruling: C2-A-027 and C2-M-052 keep the attributes on the hard_break; C2-W-117 reports them at write.
it('C2-M-052, C2-W-117: keeps the attributes of a break and reports them once at its attrs', () => {
  const result = importDocument('<p>a<br aria-label="KEPT">b</p>', { from: 'html' })
  expect(result.tree.children).toEqual([{ type: 'paragraph', children: [
    { type: 'text', value: 'a' },
    { type: 'hard_break', attrs: { keyValues: [['aria-label', 'KEPT']] } },
    { type: 'text', value: 'b' },
  ] }])
  expect(result.source).toBe('a\\\nb\n')
  expect(result.diagnostics.map(entry => [entry.code, entry.channel, entry.path])).toEqual([
    ['field-unspellable', 'render-loss', '/children/0/children/1/attrs'],
  ])
})

it('C2-M-052: maps id, class and keys of a break onto one attrs', () => {
  const result = importDocument('<p>a<br aria-label="K" title="t" id="i" class="c" data-x="x">b</p>', { from: 'html' })
  expect(result.tree.children[0]).toMatchObject({ children: [{}, { type: 'hard_break', attrs: {
    id: 'i', classes: ['c'], keyValues: [['aria-label', 'K'], ['title', 't'], ['data-x', 'x']],
  } }, {}] })
  expect(result.source).toBe('a\\\nb\n')
  expect(result.diagnostics.map(entry => [entry.code, entry.path])).toEqual([
    ['field-unspellable', '/children/0/children/1/attrs'],
  ])
})

it('C2-H-161: drops an event handler and keeps the harmless attribute beside it, each break on its own', () => {
  const result = importDocument('<p>a<br title="one" onclick="x()">b<br title="two">c</p>', { from: 'html' })
  expect(result.source).toBe('a\\\nb\\\nc\n')
  expect(result.diagnostics.map(entry => [entry.code, entry.path ?? entry.message])).toEqual([
    ['import-attribute-dropped', 'Attribute onclick dropped: an event handler'],
    ['field-unspellable', '/children/0/children/1/attrs'],
    ['field-unspellable', '/children/0/children/3/attrs'],
  ])
})

it.each([
  ['<h2>a<br title="x">b</h2>', '== a\\\n   b\n', '/children/0/children/1/attrs'],
  ['<blockquote><p>a<br title="x">b</p></blockquote>', '> a\\\n> b\n', '/children/0/children/0/children/1/attrs'],
  ['<ul><li>a<br title="x">b</li></ul>', '- a\\\n  b\n', '/children/0/children/0/children/0/children/1/attrs'],
])('C2-W-117: leaves the break attribute out within %s', (html, source, path) => {
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe(source)
  expect(result.diagnostics.filter(entry => entry.code !== 'import-whitespace-normalized').map(entry => [entry.code, entry.path]))
    .toEqual([['field-unspellable', path]])
})

it('C2-M-038, C2-W-117: keeps the attributes of a cell break and reports them at the write', () => {
  const result = importDocument('<table><tr><td>a<br title="x">b<em>c<br class="z">d</em></td></tr></table>', { from: 'html' })
  expect(result.source).toBe('| a\\ |\n+ b{/c/}\\ |\n+ /d/ |\n')
  const cell = '/children/0/children/0/children/0/children/0/children/0/children'
  expect(result.diagnostics.map(entry => [entry.code, entry.path])).toEqual([
    ['field-unspellable', `${cell}/1/attrs`],
    ['structure-unspellable', `${cell}/3`],
    ['field-unspellable', `${cell}/3/children/1/attrs`],
  ])
})

it('C2-M-038, C2-M-082: reports the attributes of a break dropped at the start of a cell', () => {
  const result = importDocument('<table><tr><td><br title="x">b</td></tr></table>', { from: 'html' })
  expect(result.source).toBe('| b |\n')
  expect(result.diagnostics.map(entry => [entry.code, entry.message])).toEqual([
    ['import-whitespace-normalized', 'HTML table cell line break read as a space'],
    ['import-attribute-dropped', 'Attribute title of br dropped'],
  ])
})

it('C2-H-043, C2-M-052: a line block keeps the attributes of a kept break and reports those of a line separator', () => {
  const html = '<div class="line-block" data-carve-line-block=""><p>a<br title="x">b<br id="y"></p></div>'
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe('::: |\na\nb\\\n:::\n')
  expect(result.tree.children[0]).toMatchObject({ children: [{}, { children: [{}, { type: 'hard_break', attrs: { id: 'y' } }] }] })
  expect(result.diagnostics.map(entry => [entry.code, entry.path ?? entry.message])).toEqual([
    ['import-attribute-dropped', 'Attribute title of br dropped'],
    ['field-unspellable', '/children/0/children/1/children/1/attrs'],
  ])
})

it('C2-M-019, C2-M-082: reports the attributes of a break removed at the end of a block', () => {
  const result = importDocument('<p>a<br aria-label="K" class="c"></p>', { from: 'html' })
  expect(result.source).toBe('a\n')
  expect(result.diagnostics.map(entry => [entry.code, entry.message])).toEqual([
    ['import-whitespace-normalized', 'Whitespace at the edge of a block removed'],
    ['import-attribute-dropped', 'Attribute class of br dropped'],
    ['import-attribute-dropped', 'Attribute aria-label of br dropped'],
  ])
})

it('C2-M-082: reports no cell break inside code as dropped', () => {
  const result = importDocument('<table><tr><td>a<br title="x"><code>c<br title="y">d</code>b</td></tr></table>', { from: 'html' })
  expect(result.diagnostics.filter(entry => entry.code === 'import-attribute-dropped')).toEqual([])
  const unspelled = result.diagnostics.filter(entry => entry.code === 'field-unspellable')
  expect(unspelled.map(entry => entry.path?.endsWith('/1/attrs'))).toEqual([true])
})

it('C2-M-082: reports a trimmed break at its br, also with whitespace behind it', () => {
  const result = importDocument('<p>a<br title="x"> </p>', { from: 'html' })
  expect(result.source).toBe('a\n')
  expect(result.diagnostics.filter(entry => entry.code === 'import-attribute-dropped').map(entry => [entry.message, entry.foreignType]))
    .toEqual([['Attribute title of br dropped', 'br']])
})
