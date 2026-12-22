import { expect, it } from 'vitest'
import { details, spoiler } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'

it('preserves edits to the content handed back by the renderer', () => {
  for (const body of ['text', '[text][r]']) {
    const result = renderWithDiagnostics(':::details\n' + body + '\n:::\n\n[r]: /url', {
      extensions: details().extensions,
      renderers: { 'carve.details': { version: '1', render: (node, host) => {
        if (node.type !== 'block_extension') throw new Error('Expected details')
        const paragraph = node.fallback[0]
        if (paragraph?.type !== 'paragraph') throw new Error('Expected paragraph')
        paragraph.attrs = { classes: ['highlight'] }
        const link = paragraph.children[0]
        if (link?.type === 'link') link.href = '/changed'
        return host.blocks(node.fallback)
      } } },
    })
    expect(result.html).toBe('<p class="highlight">' + (body === 'text' ? body : '<a href="/changed">text</a>') + '</p>')
  }
})

it('retains the active view of a named footnote defined in an included file inside a claim', () => {
  const options = details()
  const parsed = parseTree(':::details\n{{ b }}\n:::', {
    extensions: options.extensions, includes: () => ({ id: 'b', text: '[r]: /inner\n\nhi[^n]\n\n[^n]: [note][r]' }),
  })
  const first = resolveTree(parsed, options)
  const html = renderTree(first)
  expect(html).toContain('<a href="/inner">note</a>')
  resolveTree(parsed)
  expect(renderTree(first)).toBe(html)
})

it('tracks generated heading targets when the first resolution had IDs disabled', () => {
  const options = spoiler()
  const parsed = parseTree('= Title\n\n[x][Title] :spoiler[[x][Title]]', { extensions: options.extensions })
  const first = resolveTree(parsed, { ...options, headingIds: 'off' })
  expect(renderTree(first).match(/\[x\]\[Title\]/g)).toHaveLength(2)
  resolveTree(parsed, { ...options, headingIds: 'lower' })
  expect(renderTree(first).match(/href="#title"/g)).toHaveLength(2)
})
