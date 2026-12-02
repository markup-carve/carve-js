import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const OPEN = '<div class="line-block" data-carve-line-block="">'

function entries(input: string, rawHtml = false): { code: string, foreignType?: string | undefined, range?: unknown }[] {
  return importDocument(input, { from: 'html', rawHtml }).diagnostics.map(({ code, foreignType, range }) => ({ code, foreignType, range }))
}

function unspellable(input: string, rawHtml = false): boolean {
  return entries(input, rawHtml).some(entry => entry.code === 'structure-unspellable')
}

it('carve#7411: removes and reports a line feed at the end of a line-block stanza', () => {
  const input = `${OPEN}<p>z\n</p></div>`
  expect(importDocument(input, { from: 'html' }).source).toBe('::: |\nz\n:::\n')
  expect(entries(input)).toEqual([
    { code: 'import-whitespace-normalized', foreignType: '#text', range: { startOffset: 52, endOffset: 54 } },
  ])
})

it('keeps the C2-M-017 entry of spaces before the stanza-end line feed and adds the C2-M-018 one', () => {
  const range = { startOffset: 52, endOffset: 55 }
  expect(entries(`${OPEN}<p>z \n</p></div>`)).toEqual([
    { code: 'import-whitespace-normalized', foreignType: '#text', range },
    { code: 'import-whitespace-normalized', foreignType: '#text', range },
  ])
})

it('ends a line at a line feed inside a stanza, as CC-2797 spells it', () => {
  const input = `${OPEN}<p>z\ny</p></div>`
  expect(importDocument(input, { from: 'html' }).source).toBe('::: |\nz\ny\n:::\n')
  expect(entries(input)).toEqual([])
})

it('removes a line feed before a <br> and the indentation after one, as in a paragraph', () => {
  expect(importDocument(`${OPEN}<p>a\n<br>b</p></div>`, { from: 'html' }).source).toBe('::: |\na\nb\n:::\n')
  expect(importDocument(`${OPEN}<p>\n  z<br>\n  b\n</p></div>`, { from: 'html' }).source).toBe('::: |\nz\nb\n:::\n')
  // A render writes `<br>` and a line feed, which stays unreported (CC-2168, CC-2171).
  expect(entries(`${OPEN}<p>a<br>\n<br>\nb</p></div>`)).toEqual([])
})

it('carve#7412: keeps the hard break of a <br> followed only by a dropped comment', () => {
  const input = `${OPEN}<p>z<br><!--c--></p></div>`
  expect(importDocument(input, { from: 'html' }).source).toBe('::: |\nz\\\n:::\n')
  expect(entries(input)).toEqual([
    { code: 'import-element-dropped', foreignType: '#comment', range: { startOffset: 57, endOffset: 65 } },
  ])
  expect(importDocument(`${OPEN}<p>z<br><!--c--> </p></div>`, { from: 'html' }).source).toBe('::: |\nz\\\n:::\n')
  expect(importDocument(`${OPEN}<p>z<br><wbr></p></div>`, { from: 'html' }).source).toBe('::: |\nz\\\n:::\n')
})

it('keeps a comment kept with rawHtml as the next line', () => {
  const input = `${OPEN}<p>z<br><!--c--></p></div>`
  expect(importDocument(input, { from: 'html', rawHtml: true }).source).toBe('::: |\nz\n`<!--c-->`{=html}\n:::\n')
})

it('imports 1500 line-feed, break and comment variants of a stanza without a writer loss', () => {
  const leads = ['', 'z', 'a b', '&nbsp;z', '<em>e</em>']
  const seps = ['\n', ' \n', '\n ', '\n\n', '\r\n', '<br>', '<br>\n', '\n<br>', ' <br>', '<br><!--c-->', '<!--c-->', '<wbr>']
  const mids = ['', 'y', 'q r']
  const frames: [string, string][] = [['', ''], ['<p>s</p>', ''], ['', '\n<p>s</p>']]
  let count = 0
  for (const lead of leads) {
    for (const first of seps) {
      for (const mid of mids) {
        for (const second of seps) {
          const [before, after] = frames[count++ % 3]!
          const input = `${OPEN}${before}<p>${lead}${first}${mid}${second}</p>${after}</div>`
          expect(unspellable(input), input).toBe(false)
        }
      }
    }
  }
  expect(count).toBeGreaterThanOrEqual(1500)
})
