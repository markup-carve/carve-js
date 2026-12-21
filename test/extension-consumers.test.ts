import { expect, it } from 'vitest'
import { blockParentOffset } from '../lint/block-path.ts'
import { prepareLint } from '../lint/lint.ts'
import { details, listTable, mermaid, spoiler } from '../public/extensions.ts'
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
