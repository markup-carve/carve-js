import { expect, it } from 'vitest'
import { details, tabs } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/api.ts'
import { box } from './extension-reference-fixture.ts'

const group = (name: string, text: string) => ':::: tabs\n::: tab "' + name + '"\n' + text + '\n:::\n::::'

it.each(['css', 'aria'] as const)('allocates %s groups in order when only the second contains a reference', mode => {
  const source = ['::: footnotes\n:::', group('First', 'a'), group('Second', 'b ^[note]')].join('\n\n')
  const { html } = renderWithDiagnostics(source, tabs({ mode }))
  expect(html.indexOf('id="tabs-1-0"')).toBeLessThan(html.indexOf('>First<'))
  expect(html.indexOf('id="tabs-2-0"')).toBeGreaterThan(html.indexOf('>First<'))
  expect(html).toContain('id="tabs-1-0"')
})

it('counts a group in the placed note before a later group referencing it', () => {
  const source = ['see[^n]', '::: footnotes\n:::', group('Last', 'z[^n]'),
    '[^n]: hello\n\n  ' + group('First', 'a').replaceAll('\n', '\n  ')].join('\n\n')
  const { html } = renderWithDiagnostics(source, tabs())
  expect(html).toContain('for="tabs-1-0">First')
  expect(html).toContain('for="tabs-2-0">Last')
})

it('charges the derived text budget for the body before its following section title', () => {
  const source = '{#a}\n= ' + 'A'.repeat(10000) + '\n\nsee ^[n]\n\n::: footnotes "Title </#a>"\n' +
    Array<string>(100).fill('</#a>').join(' ') + '\n:::'
  const { html, diagnostics } = renderWithDiagnostics(source)
  expect(diagnostics.filter(d => d.code === 'derived-text-budget').map(d => d.path)).toEqual(['/children/2/title/1'])
  expect(html).toContain('Title <a href="#a">a</a>')
})

it('projects the active number of a named reference into the shared core copy', () => {
  const ext = box(true)
  ext.transform = c => c.form === 'inline' ? {
    type: 'inline_extension', name: 'test.box', version: '1', fallback: c.children,
    children: [{ type: 'inline_footnote', children: [{ type: 'text', value: 'extra' }] }, ...c.children],
  } : null
  const numbers: (number | undefined)[] = []
  renderWithDiagnostics(':box[[^n]]\n\n[^n]: body', {
    extensions: [ext], renderers: { 'test.box': { version: '1', render: (node, host) => {
      for (const child of [...node.children, ...node.fallback ?? []]) if (child.type === 'footnote_ref') numbers.push(child.number)
      return host.inlines(node.children)
    } } },
  })
  expect(numbers).toEqual([2, 2])
})

it('uses the final depth when a nested inline renderer removes the last reference', () => {
  const ext = details()
  let calls = 0
  const options = { extensions: [...ext.extensions, box(true)], renderers: { ...ext.renderers,
    'test.box': { version: '1', render: () => { calls++; throw new Error('test') } } } }
  const source = '::: footnotes\n::::details "Title"\nbody :box[^[lost]]\n::::\n:::'
  const { html } = renderWithDiagnostics(source, options)
  expect(calls).toBe(1)
  expect(html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
})
