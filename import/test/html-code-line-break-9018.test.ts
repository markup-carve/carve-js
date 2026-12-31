import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import cases from './fixtures/html-code-line-break-9018.json' with { type: 'json' }

const read = (html: string, rawHtml = false): ReturnType<typeof importDocument> => importDocument(html, { from: 'html', rawHtml })
const values = (html: string, rawHtml = false): string[] =>
  [...JSON.stringify(read(html, rawHtml).tree).matchAll(/"type":"code(?:_block)?","value":("(?:[^"\\]|\\.)*")/gu)]
    .map(match => JSON.parse(match[1]!) as string)

describe('a <br> in code (C2-M-030, C2-M-022, C2-M-045, C2-M-046)', () => {
  // Copied from the import fixtures of the specification, with the cause html-code-line-break.
  it.each(cases)('$id', ({ input, expected }) => {
    const result = read(input)
    expect(result.tree.children).toEqual(expected.tree.children)
    expect(result.source).toBe(expected.carve)
    if (expected.lossesComplete) expect(result.diagnostics.map(entry => entry.code)).toEqual(expected.losses.map(loss => loss.code))
  })

  it.each([
    ['<pre><br>a</pre>', ['\na\n']],
    ['<pre><br></pre>', ['\n']],
    ['<pre></pre>', ['']],
    ['<pre><b><i>a<br></i></b><u>b</u></pre>', ['a\nb\n']],
    ['<pre>x<br><code>a<br>b</code><br>y</pre>', ['a\nb\n']],
    ['<p><code>a<b><br></b>b</code></p>', ['a b']],
    ['<p><code>a<br><br>b</code></p>', ['a  b']],
  ])('reads %s', (html, expected) => {
    expect(values(html)).toEqual(expected)
  })

  it('reads a <br> in the text of a raw element that rawHtml keeps', () => {
    expect(values('<pre>a<object>b<br>c</object>d</pre>', true)).toEqual(['ab\ncd\n'])
    expect(values('<pre>a<object>b<br>c</object>d</pre>')).toEqual(['ad\n'])
  })

  it('gives the value of the same text with line feeds for a <br> on every line', () => {
    const lines = Array.from({ length: 6000 }, (_, at) => `line ${at}`)
    expect(values(`<pre>${lines.join('<br>')}</pre>`)).toEqual(values(`<pre>${lines.join('\n')}</pre>`))
  })
})
