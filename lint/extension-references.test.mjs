import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'
import { expect, it } from 'vitest'
import { details, spoiler } from '../public/extensions.ts'
import { lint, parse } from '../src/index.ts'

it('checks the active destination without resolving the inactive slot (carve#8388)', () => {
  const options = { extensions: [...details().extensions, ...spoiler().extensions] }
  for (const [prefix, field] of [['', 'href'], ['!', 'src']]) {
    const body = prefix + '[k]'
    const definition = '\n[k]: u "Tip"'
    const source = ':::details\n' + body + '\n:::' + definition
    const node = parse(source, options).children[0]
    const slot = node.slots.body[0].children[0]
    expect(slot).not.toHaveProperty(field)
    expect(slot).not.toHaveProperty('tooltip')
    expect(node.fallback[0].children[0]).toMatchObject({ [field]: 'u', tooltip: 'Tip' })
    expect(lint(source, options)).toEqual([])
    expect(lint(':spoiler[' + body + ']\n' + definition, options)).toEqual([])
    expect(lint(source.slice(0, -definition.length).replace('[k]', '[x][k]'), options).map(entry => entry.code)).toEqual(['unresolved-reference-link'])
  }
})

it('retains the source view for handwritten and unmatched extension lint rules', () => {
  const source = ':::details\n[here][r]\n:::\n\n[r]: /url'
  const options = { extensions: details().extensions, rules: { 'non-descriptive-link-text': 'on' } }
  expect(lint(source, options).map(entry => entry.code)).toEqual(['non-descriptive-link-text'])
  expect(lint(':box[[text][r]]\n\n[r]: /url', { extensions: [box(false)] })).toEqual([])
})

const box = shared => ({
  name: 'test.box', version: '1', matcher: { form: 'inline', name: 'box' }, props: {}, slots: {},
  transform: claim => ({
    type: 'inline_extension', name: 'test.box', version: '1', children: claim.children,
    fallback: shared ? claim.children : [],
  }),
})

it('writes unresolved failure fallbacks after repeated resolution and with shared children', () => {
  const failure = { version: '1', render: () => { throw new Error('test failure') } }
  const options = { extensions: details().extensions }
  const parsed = parseTree(':::details\n[here][r]\n:::\n\n[r]: /url', options)
  resolveTree(parsed, options)
  expect(renderTree(resolveTree(parsed, { ...options, renderers: { 'carve.details': failure } }))).toBe('<p>[here][r]</p>')
  expect(renderWithDiagnostics(':box[[text][r]]\n\n[r]: /url', {
    extensions: [box(true)], renderers: { 'test.box': failure },
  }).html).toBe('<p>[text][r]</p>')
})
