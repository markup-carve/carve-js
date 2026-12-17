import { expect, it } from 'vitest'
import { parse, renderWithDiagnostics } from '../src/index.ts'

it('reports a denied autolink on its href with or without positions', () => {
  const source = '<javascript:b>\n'
  const tree = parse(source, { positions: false })
  const denied = { code: 'destination-denied', severity: 'error', channel: 'render-loss', path: '/children/0/children/0/href' }
  const supplied = renderWithDiagnostics(tree)
  expect(supplied.html).toBe('<p><a href="">javascript:b</a></p>')
  expect(supplied.diagnostics).toMatchObject([denied])
  expect(supplied.diagnostics[0]).not.toHaveProperty('range')
  expect(renderWithDiagnostics(parse(source)).diagnostics).toMatchObject([denied])
  expect(renderWithDiagnostics(source).diagnostics).toMatchObject([
    { ...denied, path: '/children/0/children/0', range: { startOffset: 1, endOffset: 13 } },
  ])
})
