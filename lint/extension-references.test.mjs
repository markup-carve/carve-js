import { createIncrementalLintSession } from './incremental.ts'
import { box } from '../test/extension-reference-fixture.ts'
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

it('invalidates an inactive reference in the lint cache when its definition changes', () => {
  const options = { extensions: [box(false)], rules: { 'non-descriptive-link-text': 'on' } }
  const session = createIncrementalLintSession(options)
  const base = ':box[[here][r]]\n\none\n\ntwo\n\nthree\n\nfour\n\n'
  for (const key of ['r', 's', 'r']) {
    const source = base + '[' + key + ']: /url'
    expect(session.analyze(source).diagnostics).toEqual(lint(source, options))
  }
})
