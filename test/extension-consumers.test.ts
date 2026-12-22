import { expect, it } from 'vitest'
import { blockParentOffset } from '../lint/block-path.ts'
import { prepareLint } from '../lint/lint.ts'
import { colorSwatch, details, externalLinks, listTable, mermaid, smartQuotes, spoiler } from '../public/extensions.ts'
import { parse, parseWithDiagnostics, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

it('uses the list-table slots for Markdown reference targets', () => {
  const source = '::: list-table\n- - [docs][r]\n  - ![a][r]\n:::\n\n[r]: /url "Tip"'
  const tree = parse(source, { extensions: listTable().extensions })
  expect(toMarkdown(tree).output).toContain('| [docs](/url "Tip") | ![a](/url "Tip") |')
})

it('keeps reference destinations private when a renderer uses a nested ordinary fallback', () => {
  const source = ':::details\n:spoiler[[x][r]]\n:::\n\n[r]: /url'
  const extensions = [...details().extensions, ...spoiler().extensions]
  expect(render(source, { extensions, renderers: details().renderers })).toContain('<a href="/url">x</a>')
})

it('exposes the ordinary parse tree on a prepared lint handle', () => {
  const source = ':::details\n[x][r]\n:::\n\n[r]: /url "Tip"'
  const options = { extensions: details().extensions }
  expect(prepareLint(source, options).document).toEqual(parse(source, options))
})

it('locates the selected unclosed claim after a closed inclusion of the same file', () => {
  const source = '{{ b }}\n\n{{ b @lines:1-1 }}'
  const includes = () => ({ id: 'b', text: '```mermaid\n```' })
  const { diagnostics } = parseWithDiagnostics(source, { includes, extensions: mermaid().extensions })
  expect(diagnostics).toContainEqual(expect.objectContaining({
    code: 'unclosed-code-fence', path: '/children/1/children/0', range: { startOffset: 0, endOffset: 10 },
  }))
})

it('allows a named slot to have the same name as a structural step', () => {
  const parent = '/children/0'
  for (const name of ['slots', 'children', 'fallback', 'body']) {
    expect(blockParentOffset(parent + '/slots/' + name + '/0')).toBe(parent.length)
  }
})

it('resolves a fallback deliberately emitted by a successful renderer', () => {
  expect(render(':color[[x][r]]\n\n[r]: /url', colorSwatch())).toContain('<a href="/url">x</a>')
})

it('keeps reference targets in nested Markdown table content and outside the table', () => {
  const extensions = [...listTable().extensions, ...spoiler().extensions]
  const nested = '::: list-table\n- - :spoiler[[docs][r]]\n  - ok\n:::\n\n[r]: /url'
  const heading = '::: list-table\n- - = Head\n  - ok\n:::\n\nSee [docs][Head].'
  expect(toMarkdown(parse(nested, { extensions })).output).toContain('[docs](/url)')
  expect(toMarkdown(parse(heading, { extensions })).output).toContain('[docs](#Head)')
})

it('uses the scoped definition when writing a nested fallback', () => {
  const extensions = [...details().extensions, ...spoiler().extensions]
  const text = '[r]: /inner\n\n:::details\n:spoiler[[text][r]]\n:::'
  const includes = () => ({ id: 'b', text })
  const html = render('[r]: /outer "Outer"\n\n{{ b }}', { extensions, includes, renderers: details().renderers })
  expect(html).toContain('<a href="/inner">text</a>')
})

it('runs document transforms on the references a nested host writes', () => {
  const extensions = [...details().extensions, ...spoiler().extensions, ...externalLinks().extensions]
  const source = ':::details\n:spoiler[[text][r]] and [text][r]\n:::\n\n[r]: https://example.com'
  const html = render(source, { extensions, renderers: details().renderers })
  expect(html.match(/target="_blank"/g)).toHaveLength(2)
})

it('keeps quote typography when preparing a public document for lint', () => {
  const options = { extensions: smartQuotes({ locale: 'ja' }).extensions }
  const source = '= "Title"\n\n[see]["Title"]'
  expect(prepareLint(source, options).document).toEqual(parse(source, options))
})
