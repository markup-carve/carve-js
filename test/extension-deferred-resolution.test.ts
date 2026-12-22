import { expect, it } from 'vitest'
import { citations, colorSwatch, details, spoiler } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'

it('resolves transformed copies independently when a transform declines and a loss triggers replay', () => {
  const colors = colorSwatch()
  const result = renderWithDiagnostics(':color[[test][r]]\n\n[r]: /url\n\n`c`{=latex}', {
    ...colors, extensions: [...colors.extensions, ...citations().extensions],
  })
  expect(result.html).toContain('<a href="/url">test</a>')
  expect(result.diagnostics.map(d => d.code)).toEqual(['raw-format-dropped'])
})

it('restores nested claims under a renderer-built wrapper without mutating that wrapper', () => {
  const result = renderWithDiagnostics(':::details\n:spoiler[[x][r]]\n:::\n\n[r]: /url', {
    extensions: [...spoiler().extensions, ...details().extensions],
    renderers: {
      'carve.details': { version: '1', render: (node, host) => {
        if (node.type !== 'block_extension') throw new Error('Expected details')
        const children = node.slots?.['body']?.filter(child => child.type === 'paragraph') ?? []
        return host.blocks([Object.freeze({ type: 'block_quote', children })])
      } },
      'carve.spoiler': { version: '1', render: () => { throw new Error('test') } },
    },
  })
  expect(result.html).toBe('<blockquote><p>[x][r]</p></blockquote>')
  expect(result.diagnostics).toMatchObject([{ code: 'extension-renderer-failed', path: '/children/0/slots/body/0/children/0' }])
})

it('retains the active extension context when inline note bodies are visited later', () => {
  const options = spoiler()
  const parsed = parseTree(':spoiler[see ^[a [link][r]]]\n\n[r]: /url', { extensions: options.extensions })
  const first = resolveTree(parsed, options)
  const html = renderTree(first)
  expect(html).toContain('<a href="/url">link</a>')
  resolveTree(parsed)
  expect(renderTree(first)).toBe(html)
})

it('leaves extension references unresolved once a reused heading loses its generated id', () => {
  const options = spoiler()
  const parsed = parseTree('= Title\n\n[x][Title] :spoiler[[x][Title]]', { extensions: options.extensions })
  const first = resolveTree(parsed, options)
  expect(renderTree(first).match(/href="#Title"/g)).toHaveLength(2)
  resolveTree(parsed, { ...options, headingIds: 'off' })
  expect(renderTree(first).match(/\[x\]\[Title\]/g)).toHaveLength(2)
})
