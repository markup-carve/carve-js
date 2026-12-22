import { expect, it } from 'vitest'
import { codeGroup, tabs } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition, ExtensionRenderer } from '../src/extensions/types.ts'
import { box } from './extension-reference-fixture.ts'

const failure: ExtensionRenderer = { version: '1', render: () => { throw new Error('test') } }
const named = (name: string): ExtensionDefinition => ({ ...box(true), name: 'test.' + name, matcher: { form: 'inline', name },
  transform: c => c.form === 'inline' ? { type: 'inline_extension', name: 'test.' + name, version: '1',
    children: c.children, fallback: c.children } : null })
const block: ExtensionDefinition = { ...box(true), name: 'test.block', matcher: { form: 'div', name: 'block' },
  transform: c => c.form === 'div' ? { type: 'block_extension', name: 'test.block', version: '1',
    children: c.body, fallback: structuredClone(c.body) } : null }
const numbered: ExtensionRenderer = { version: '1', render: (node, host) => ({ type: 'fragment',
  children: [{ type: 'text', value: '(' + host.nextId('test') + ')' }, host.inlines(node.children)] }) }

it.each([1, 2])('keeps a written reference when call %d of its nested renderer fails', failing => {
  let calls = 0
  const { html } = renderWithDiagnostics(':outer[:box[x^[note]]]', { extensions: [box(true), named('outer')], renderers: {
    'test.outer': { version: '1', render: (node, host) => ({ type: 'fragment',
      children: [host.inlines(node.children), host.inlines(node.children)] }) },
    'test.box': { version: '1', render: (node, host) => {
      if (++calls === failing) throw new Error('test')
      return host.inlines(node.children)
    } },
  } })
  expect(html).toContain('[^]')
  expect(html.match(/href="#fn1"/g)).toHaveLength(1)
  expect(html).toContain('<li id="fn1">')
})

it.each([undefined, ['-x']])('shares radio names between public ids and tabs with suffixes %j', suffixes => {
  const group = ':::: tabs\n::: tab "A"\na\n:::\n::::'
  const options = { extensions: [...tabs().extensions, box(true)], renderers: { ...tabs().renderers,
    'test.box': { version: '1', render: (_node, host) => ({ type: 'text', value: host.nextId('tabs', suffixes) }) } satisfies ExtensionRenderer } }
  const before = renderWithDiagnostics(':box[x]\n\n' + group, options).html
  expect(before).toContain('<p>tabs-1</p>')
  expect(before).toContain('name="tabs-2" id="tabs-2-0"')
  const after = renderWithDiagnostics('{#tabs-1-0}\ntext\n\n' + group + '\n\n:box[x]', options).html
  expect(after).toContain('name="tabs-2" id="tabs-2-0"')
  expect(after).toContain('<p>tabs-3</p>')
})

it('calls renderers of the placement body, title, notes and suffix in order', () => {
  const calls: string[] = []
  const { html } = renderWithDiagnostics('see[^n]\n\n::: footnotes ":box[title]"\n:box[body]\n:::\n\n:box[suffix [^n]]\n\n[^n]: :box[note]', {
    extensions: [box(true)], renderers: { 'test.box': { version: '1', render: (node, host) => {
      calls.push(host.plainText(node.children).trim())
      return numbered.render?.(node, host) ?? { type: 'text', value: '' }
    } } } })
  expect(calls).toEqual(['body', 'title', 'note', 'suffix'])
  expect(html.match(/\(test-\d\)\w+/g)).toEqual(['(test-1)body', '(test-2)title', '(test-3)note', '(test-4)suffix'])
})

it.each(['::: footnotes ":box[^[lost]]"\nBODY\n:::', '::: footnotes "Title"\nBODY\n:::\n\n:box[^[lost]]'])(
  'gives a body renderer the final depth after cancellation in %j', template => {
    const depths: number[] = []
    const options = { extensions: [box(true), named('id'), block], renderers: { 'test.box': failure, 'test.id': numbered,
      'test.block': { version: '1', render: (node, host) => {
        depths.push(host.blockDepth)
        return { type: 'element', name: 'aside', children: [{ type: 'text', value: '\n' }, host.blocks(node.children, host.blockDepth + 1)] }
      } } satisfies ExtensionRenderer } }
    const source = template.replace('BODY', '::::: block\n:id[a]\n\n- b\n:::::') + '\n\n:id[last]'
    const { html, diagnostics } = renderWithDiagnostics(source, options)
    expect(depths).toEqual([0, 1])
    expect(html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
    expect(diagnostics).toHaveLength(1)
  })

it('repeats the failures of a body that is written again without another call', () => {
  let calls = 0
  const { html, diagnostics } = renderWithDiagnostics('::: footnotes\n:::: block\n:box[^[lost]]\n::::\n:::', {
    extensions: [box(true), block], renderers: {
      'test.box': { version: '1', render: () => { calls++; throw new Error('test') } },
      'test.block': { version: '1', render: (node, host) => host.blocks(node.children, host.blockDepth) } } })
  expect(calls).toBe(1)
  expect(html).toContain('[^]')
  expect(diagnostics.map(d => d.code)).toEqual(['extension-renderer-failed'])
})

it.each([tabs(), tabs({ mode: 'aria' }), codeGroup(), codeGroup({ mode: 'aria' })])(
  'writes panel content at its own depth in a canceled placement', bundle => {
    const code = '::::: code-group\n```js\nx\n```\n:::::'
    const panel = '::::: tabs\n:::::: tab "A"\npara\n\n- x\n\n| a |\n::::::\n:::::'
    const options = { extensions: [...bundle.extensions, box(true)], renderers: { ...bundle.renderers, 'test.box': failure } }
    const source = '::: footnotes ":box[^[lost]]"\n' + panel + '\n\n' + code + '\n:::'
    expect(renderWithDiagnostics(source, options).html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
  })
