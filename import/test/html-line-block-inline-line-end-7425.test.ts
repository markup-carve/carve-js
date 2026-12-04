import { expect, it } from 'vitest'
import { parse } from '../../src/index.ts'
import { importDocument, ImportLimitError } from '../src/index.ts'

const stanza = (html: string): string => `<div class="line-block" data-carve-line-block=""><p>${html}</p></div>`
const read = (html: string): ReturnType<typeof importDocument> => importDocument(stanza(html), { from: 'html' })
const codes = (html: string): string[] => read(html).diagnostics.map(entry => entry.code)

it.each([
  ['<em>a\nb</em>', '/a/\n/b/', []],
  ['<em>a<br>b</em>', '/a/\n/b/', []],
  ['<em>a\n</em>b', '/a/\nb', []],
  ['x <em>a<br>\nb</em> y', 'x /a/\n/b/ y', ['import-whitespace-normalized']],
])('carve#7425: splits an inline element at the line end in %j', (html, body, expected) => {
  expect(read(html).source).toBe(`::: |\n${body}\n:::\n`)
  expect(codes(html)).toEqual(expected)
})

it.each([
  ['<em id="i" class="c">a\nb</em>', '/a/{#i .c}\n/b/{.c}'],
  ['<em id="i"><br>a<br>b</em>', '\\\n/a/{#i}\n/b/'],
  ['<a href="u" title="t" id="i">a<br>b</a>', '[a](u "t"){#i}\n[b](u "t")'],
  ['<em><strong id="k">a\nb<br>c</strong>\nd</em> e', '/*a*{#k}/\n/*b*/\n/*c*/\n/d/ e'],
])('C2-M-072: keeps the fields on each copy and the id on the first in %j', (html, body) => {
  expect(read(html).source).toBe(`::: |\n${body}\n:::\n`)
  expect(codes(html)).toEqual([])
})

it('C2-M-069: reads an element that held only line ends as an empty one', () => {
  expect(read('a<span id="x"><br></span>b').source).toBe('::: |\na[]{#x}\nb\n:::\n')
  expect(read('a<em><br></em>b').source).toBe('::: |\na\nb\n:::\n')
  expect(codes('a<em id="x"><br></em>b')).toEqual(['import-structure-repaired'])
})

it('reports a reference form that the split text no longer spells once', () => {
  const html = '<a href="/u" data-carve-ref="a b" data-carve-ref-collapsed="">a\nb</a>'
  expect(read(html).source).toBe('::: |\n[a][a b]\n[b][a b]\n:::\n\n[a b]: /u\n')
  expect(codes(html)).toEqual(['import-carrier-ignored'])
})

it.each([
  '<a href="/u" data-carve-ref="a b" data-carve-ref-collapsed=""><br></a>',
  '<a href="/u" data-carve-ref="a b" data-carve-ref-shortcut=""><br></a>',
])('carve-js#6133: checks the form on a reference containing only line ends in %j', (link) => {
  const html = `x ${link} y`
  const result = read(html)
  expect(result.source).toBe('::: |\nx [][a b]\ny\n:::\n\n[a b]: /u\n')
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-whitespace-normalized', 'import-carrier-ignored'])
})

it('leaves elements outside a stanza and inline notes whole', () => {
  const after = importDocument(`${stanza('<em>a\nb</em>')}<p><em>a\nb</em></p>`, { from: 'html' })
  expect(after.source).toBe('::: |\n/a/\n/b/\n:::\n\n/a\nb/\n')
})

it('counts the copies against maxNodes', () => {
  const html = stanza(`<em>${'a\n'.repeat(50)}b</em>`)
  expect(() => importDocument(html, { from: 'html', maxNodes: 20 })).toThrow(ImportLimitError)
  expect(() => importDocument(html, { from: 'html', maxNodes: 1000 })).not.toThrow()
})

it('splits 1440 nested variants without a loss, and the written source reads back as the tree', () => {
  const tags: [string, string][] = [['<em>', '</em>'], ['<strong id="i" class="c">', '</strong>'], ['<a href="u">', '</a>'],
    ['<span lang="de">', '</span>'], ['<kbd>', '</kbd>'], ['<em><del>', '</del></em>']]
  const ends = ['\n', '<br>', '<br>\n', '\n<br>', '<br><br>']
  const heads = ['', 'a', 'a&nbsp;&nbsp;', '<code>c</code>']
  const tails = ['', 'b', '<u>b</u>\nc']
  const frames: [string, string][] = [['', ''], ['x ', ' y'], ['x<br>', '<br>y'], ['x\n', '\ny']]
  let count = 0
  const bodies = ends.flatMap(end => heads.flatMap(head => tails.map(tail => `${head}${end}${tail}`)))
  for (const [open, close] of tags) for (const body of bodies) for (const [before, after] of frames) {
    const html = `${before}${open}${body}${close}${after}`
    const result = read(html)
    expect(result.diagnostics.filter(entry => /unspellable/.test(entry.code)), html).toEqual([])
    expect(parse(result.source).children.length, html).toBe(1)
    expect(shape(parse(result.source).children[0]), html).toEqual(shape(result.document.children[0]))
    count++
  }
  expect(count).toBe(1440)
})

/** The line count of a line block and the text of each line. */
function shape(block: unknown): string[] {
  return (block as { children: unknown[] }).children.map(line => textOf(line))
}

function textOf(node: unknown): string {
  const { type, value, children } = node as { type: string, value?: string, children?: unknown[] }
  if (type === 'hard_break') return '\\'
  return value ?? (children ?? []).map(textOf).join('')
}
