import { expect, it } from 'vitest'
import { parseTree, renderBlockFragments, renderWithDiagnostics } from '../src/api.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const renderers = { 'test.box': { version: '1', render: () => { throw new Error('test') } } }
const failed = { extensions: [box(true)], renderers }

it('runs code callbacks once in output order across the directive, notes and later blocks', () => {
  const calls: string[] = []
  const source = 'see[^n]\n\n::: footnotes "Notes"\n```\nfirst\n```\n:::\n\n```\nlast\n```\n\n[^n]: hello\n\n  ```\n  middle\n  ```'
  const { html } = renderWithDiagnostics(source, { ...failed, codeBlockRenderer: node => {
    calls.push(node.value.trim())
    return '<pre>' + calls.length + '</pre>'
  } })
  expect(calls).toEqual(['first', 'middle', 'last'])
  expect(html.match(/<pre>\d<\/pre>/g)).toEqual(['<pre>1</pre>', '<pre>2</pre>', '<pre>3</pre>'])
})

it.each(['::: footnotes "Notes"\n:box[^[a]]\n:::', '::: footnotes ":box[^[a]]"\nbody\n:::'])(
  'keeps the ordinary directive when its content discards the last note in %s', source => {
    const { html, diagnostics } = renderWithDiagnostics(source, failed)
    expect(html).toContain('<div class="footnotes">')
    expect(html).toContain('<p class="admonition-title">')
    expect(html).toContain('[^]')
    expect(html).not.toContain('doc-endnotes')
    expect(diagnostics.filter(d => d.code === 'extension-renderer-failed')).toHaveLength(1)
  })

it('skips losses and callbacks from notes made unreachable in an earlier note', () => {
  const calls: string[] = []
  const source = 'see[^n]\n\n[^n]: :box[[^m]]\n\n[^m]: `x`{=latex}\n\n  ```\n  hidden\n  ```'
  const { html, diagnostics } = renderWithDiagnostics(source, {
    ...failed, strictLosses: true, allowLosses: ['extension-renderer-failed'],
    codeBlockRenderer: node => { calls.push(node.value); return null },
  })
  expect(diagnostics).toEqual([])
  expect(calls).toEqual([])
  expect(html).toContain('id="fn1"')
  expect(html).not.toContain('id="fn2"')
})

it('shares a transformed footnote placement across source fragments at their own offsets', () => {
  const ext = box(true)
  ext.documentTransform = { transform: view => {
    view.children.splice(1, 0, { type: 'directive', kind: 'footnotes', children: [] })
    return view
  } }
  const tree = parseTree('before ^[note]\n\nafter').document
  const fragments = renderBlockFragments(tree, { extensions: [ext], renderers })
  expect(fragments).toHaveLength(2)
  expect(fragments[0]).toMatch(/before.*\n<section role="doc-endnotes"/)
  expect(fragments[1]).toContain('</section>\n<p>after</p>')
  expect(Object.hasOwn(fragments, '-1')).toBe(false)
})

it.each(['', '::: footnotes "Notes"\n:::\n\n'])('keeps discarded endnotes out of HTML diffs with host %s', host => {
  const tree = (word: string) => parseTree(host + ':box[^[inner]]\n\n' + word, { extensions: failed.extensions }).document
  const html = renderDiff(tree('old'), tree('new'), failed)
  expect(html).toContain('carve-diff')
  expect(html).not.toContain('doc-endnotes')
  expect(html).not.toContain('fnref1')
  if (host) expect(html).toContain('<div class="footnotes">')
})

it('calls the highlighter in output order even with a later discarded reference', () => {
  const calls: string[] = []
  const source = 'see[^n]\n\n::: footnotes\n:::\n\n```\nlater\n```\n\n:box[[^n]]\n\n[^n]: body\n\n  ```\n  earlier\n  ```'
  const { html } = renderWithDiagnostics(source, { ...failed, codeBlockRenderer: node => {
    calls.push(node.value.trim())
    return '<pre>' + calls.length + '</pre>'
  } })
  expect(calls).toEqual(['earlier', 'later'])
  expect(html).toMatch(/<pre>1<\/pre>[\s\S]*<\/section>\n<pre>2<\/pre>/)
  expect(html).not.toContain('href="#fnref1-2"')
})

it('preserves literal code whitespace when a later failure changes a directive into a div', () => {
  const source = '::: footnotes\n```\nfirst\n  second\n```\n:::\n\n:box[^[lost]]'
  const { html } = renderWithDiagnostics(source, failed)
  expect(html).toContain('<div class="footnotes">\n  <pre><code>first\n  second\n</code></pre>\n</div>')
})

it('retains the live directive body in a diff alongside the surviving note', () => {
  const tree = (word: string) => parseTree('see ^[live]\n\n::: footnotes\nbody :box[^[lost]]\n:::\n\n' + word,
    { extensions: failed.extensions }).document
  const html = renderDiff(tree('old'), tree('new'), failed)
  expect(html).toContain('<p>body [^]</p>')
  expect(html).toContain('id="fn1"')
  expect(html).not.toContain('id="fn2"')
})

it('applies heading indentation only once to a captured note placement', () => {
  const tree = (word: string) => parseTree('# A\n\n## B\n\nsee ^[live]\n\n::: footnotes\nbody\n:::\n\n' + word).document
  const html = renderDiff(tree('old'), tree('new'))
  expect(html).toContain('\n    <p>body</p>\n    <section role="doc-endnotes"')
  expect(html).toContain('\n      <ol>\n        <li id="fn1">')
})

it('assigns generated IDs to the note before an unrelated later extension', () => {
  const source = 'see[^n]\n\n::: footnotes\n:::\n\n:box[later]\n\n[^n]: :box[first]'
  const { html } = renderWithDiagnostics(source, {
    extensions: [box(true)], renderers: { 'test.box': { version: '1', render: (node, host) => ({
      type: 'text', value: host.nextId('test') + ' ' + host.plainText(node.children),
    }) } },
  })
  expect(html).toContain('test-1 first')
  expect(html).toContain('test-2 later')
})

it('does not mark an unchanged note as replaced when its heading depth changes', () => {
  const source = 'see ^[live]\n\n::: footnotes\n:::'
  const html = renderDiff(parseTree(source).document, parseTree('# Added\n\n' + source).document)
  expect(html.match(/role="doc-endnotes"/g)).toHaveLength(1)
  expect(html).not.toContain('<del class="carve-diff">')
})
