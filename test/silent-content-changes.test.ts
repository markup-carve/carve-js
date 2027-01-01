// Content that a render, a write or a fix dropped or changed without a report.
import { expect, it } from 'vitest'
import { fix, fixEdits, lint, render, summarizeTreeChanges } from '../public/index.ts'
import { type DocumentNode, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

it.each([
  ['|x\\| {title="a|b"}', '<p>|x| {title="a|b"}</p>'],
  ['|x|y\\| {title="a|b"}', '<p>|x|y| {title="a|b"}</p>'],
])('C2-B-166, C2-B-169: %s has no closing pipe before its brace block', (source, html) => {
  expect(render(source).trim()).toBe(html)
})

it('C2-B-166: an escaped pipe in a cell leaves the later closing pipe', () => {
  expect(render('|x\\|y| {title="a|b"}')).toContain('<tr title="a|b"><td>x|y</td></tr>')
})

it('C2-W-005: a row whose cell and attribute each hold a backtick is still written', () => {
  const tree = parse('| [txt](url "\\`") |{title="x`|y"}')
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source), tree)).toBe(true)
})

it.each(['[x][]', '[x][ ]', '[x]'])('C2-I-079: a definition with a blank label takes no reference, %s', (use) => {
  const source = `${use}\n\n[x]: https://a\n[ ]: https://b\n`
  expect(render(source)).toBe(render(source, {}))
  expect(render(source)).not.toContain('href="https://b"')
  expect(render(source)).toContain('[ ]: https://b')
})

it.each(['', '> ', '  '])('C2-B-137: a comment between attribute lines gives no key, behind "%s"', (prefix) => {
  const html = (lines: string[]): string => render((prefix === '  ' ? '- a\n\n' : '') + lines.map((line) => prefix + line).join('\n') + '\n')
  const fence = ['{.b}', '```csv', 'x,y', '```']
  expect(html(['{.a}', '%% {table}', ...fence])).toBe(html(['{.a}', ...fence]))
  expect(html(['{.a table}', '%% x', ...fence])).toContain('<table')
  const rows = ['{.b}', '|x|', '|y|']
  expect(html(['{.a}', '%% {header-rows=2}', ...rows])).toBe(html(['{.a}', ...rows]))
  expect(html(['{header-rows=1}', '%% {header-rows=2}', ...rows])).toBe(html(['{header-rows=1}', ...rows]))
})

it('C2-W-117: the attributes and the resources of the document are reported', () => {
  const document: DocumentNode = {
    ...parse('a'), attrs: { id: 'book', classes: ['a b'], keyValues: [['title', 'a\nb']] }, lang: 'de',
    resources: [{ id: 'map', mediaType: 'image/png', digest: `sha256:${'0'.repeat(64)}` }],
  }
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(source).toBe('a\n')
  expect(diagnostics.map(({ code, path }) => `${code} ${path}`)).toEqual(
    ['field-unspellable /attrs', 'field-unspellable /lang', 'field-unspellable /resources'])
})

it('fixEdits gives no edit that ends a reference', () => {
  const edits = (source: string): unknown => fixEdits(source, lint(source).find(({ code }) => code === 'markdown-strong-double-star')!)
  expect(edits('See [**N**].\n\n[**N**]: /u\n')).toBeNull()
  expect(edits('See [**N**](/u) and [a].\n\n[a]: /u\n')).toHaveLength(2)
})

it('C2-B-165: a fix keeps a byte-order mark before a second one, which is content', () => {
  expect(fix('\uFEFF\uFEFF%% Shown\n\n**x**\n').output).toBe('\uFEFF\uFEFF%% Shown\n\n*x*\n')
  expect(fix('\uFEFF**x**\n').output).toBe('\uFEFF*x*\n')
})

it('decodes the source once per pass for all plus attachments', () => {
  const decoded = (count: number): number => {
    let bytes = 0
    const { decode } = TextDecoder.prototype
    TextDecoder.prototype.decode = function (input, options) {
      bytes += input?.byteLength ?? 0
      return decode.call(this, input, options)
    }
    try {
      const { output, applied } = fix('- ä\n+\nLong text here.\n\n'.repeat(count), { upgrade: true, rules: { 'plus-attach': 'on' } })
      expect(applied['plus-attach']).toBe(count)
      expect(output).toBe('- ä\n\n  Long text here.\n\n'.repeat(count))
    } finally {
      TextDecoder.prototype.decode = decode
    }
    return bytes
  }
  expect(decoded(200) / decoded(50)).toBeLessThan(5)
})

it('matches changed blocks by index without a search', () => {
  const tree = (prefix: string): DocumentNode => parse(Array.from({ length: 400 }, (_, at) => `${prefix}${at}`).join('\n\n'), { positions: false })
  const { find } = Array.prototype
  let calls = 0
  Array.prototype.find = function (this: unknown[], test: (value: unknown, index: number, all: unknown[]) => unknown): unknown {
    return this[this.findIndex((value, index, all) => { calls++; return test(value, index, all) })]
  } as typeof find
  try {
    summarizeTreeChanges(tree('old '), tree('new '))
  } finally {
    Array.prototype.find = find
  }
  expect(calls).toBeLessThan(10_000)
})
