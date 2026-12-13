import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

type From = 'gfm' | 'markdown'

function dropped(input: string, from: From = 'gfm', strictLosses = false) {
  const result = importDocument(input, { from, ...(strictLosses ? { strictLosses } : {}) })
  const losses = result.diagnostics.filter(entry => entry.channel === 'render-loss')
  return { source: result.source, losses, ranges: losses.map(entry => entry.range) }
}

describe('the info string after a fence language is reported as dropped (carve#7851)', () => {
  it('reports the quoted title the Markdown export writes, with its byte range', () => {
    const { source, losses } = dropped('```js "Zq9marker"\nx\n```\n')
    expect(source).toBe('```js\nx\n```\n')
    expect(losses).toEqual([expect.objectContaining({ code: 'import-attribute-dropped', severity: 'warning',
      sourceLine: 1, range: { startOffset: 6, endOffset: 17 } })])
  })

  it.each<[string, string, From, number, number]>([
    ['any words', '```js title=x {.k} [g]\nx\n```\n', 'gfm', 6, 22],
    ['trailing space excluded', '```js "a"  \t\nx\n```\n', 'gfm', 6, 9],
    ['a tilde fence', '~~~js "a"\nx\n~~~\n', 'gfm', 6, 9],
    ['space before the language', '```  js   "a" \nx\n```\n', 'gfm', 10, 13],
    ['CommonMark', '```js "a"\nx\n```\n', 'markdown', 6, 9],
    ['UTF-8 offsets in a quote', '> ~~~py   ünï "t" [g]  \n> x\n> ~~~\n', 'gfm', 10, 23],
    ['a list item', '- a\n\n  ``` rb title=x\n  y\n  ```\n', 'gfm', 14, 21],
    ['after frontmatter', '---\na: 1\n---\n\n```js "a"\nx\n```\n', 'gfm', 20, 23],
    ['CRLF lines', 'p\r\n\r\n```js "a"\r\nx\r\n```\r\n', 'gfm', 11, 14],
    ['lone CR frontmatter', '---\ra: 1\r---\r\r```js "a"\rx\r```\r', 'gfm', 20, 23],
    ['an unclosed fence', '```js "a"\nx\n', 'gfm', 6, 9],
  ])('%s', (_name, input, from, startOffset, endOffset) => {
    const { losses } = dropped(input, from)
    expect(losses.map(entry => [entry.code, entry.range])).toEqual([['import-attribute-dropped', { startOffset, endOffset }]])
    expect(Buffer.from(input).subarray(startOffset, endOffset).toString()).toMatch(/^\S(?:.*\S)?$/u)
  })

  it('reports each fence on its own line', () => {
    const { losses } = dropped('```a "1"\nx\n```\n\n```b\ny\n```\n\n~~~c "3"\nz\n~~~\n')
    expect(losses.map(entry => [entry.sourceLine, entry.range])).toEqual([
      [1, { startOffset: 5, endOffset: 8 }], [9, { startOffset: 33, endOffset: 36 }]])
  })

  it('reports nothing for a fence with only a language, or with none', () => {
    for (const input of ['```js\nx\n```\n', '```js   \nx\n```\n', '```\nx\n```\n', '    ```js "a"\n', '`` `js "a"` ``\n']) {
      expect(dropped(input).losses, input).toEqual([])
    }
  })

  it('keeps offsets of the input when a table repair rewrites the source', () => {
    const input = '[r]: /u\n\n| a\\|b |\n|---|\n\n```js "a"\nx\n```\n'
    const start = Buffer.from(input).indexOf('"a"')
    expect(dropped(input).ranges).toEqual([{ startOffset: start, endOffset: start + 3 }])
  })

  it('reports a separator written as an entity, which has no span of its own', () => {
    const { losses } = dropped('```js&#32;meta\nx\n```\n')
    expect(losses.map(entry => [entry.code, entry.range])).toEqual([['import-attribute-dropped', undefined]])
  })

  it('makes the loss an error under strictLosses', () => {
    expect(dropped('```js "a"\nx\n```\n', 'gfm', true).losses.map(entry => entry.severity)).toEqual(['error'])
  })
})
