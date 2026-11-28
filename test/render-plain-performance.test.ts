import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../public/index.ts'

it('renders a long interior space run with linear CPU cost', () => {
  const source = `a${' '.repeat(64 * 1024)}b`
  const started = process.cpuUsage()
  const result = renderWithDiagnostics(source)
  const used = process.cpuUsage(started)
  expect(result.html).toBe(`<p>${source}</p>`)
  expect(result.diagnostics).toEqual([])
  expect((used.user + used.system) / 1_000).toBeLessThan(500)
}, 10_000)
