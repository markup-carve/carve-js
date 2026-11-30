import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const html = (input: string): { source: string, codes: string[] } => {
  const result = importDocument(input, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

// Port of carve-js 0.1.17 test/a-task-state-names-itself-in-html.test.ts.
describe('carve-js#5854: an item without a checkbox keeps data-task-state (C2-M-032, C2-M-053)', () => {
  it('keeps the attribute as a key', () => {
    expect(html('<ul><li data-task-state="-">plain</li></ul>')).toEqual({ source: '-{data-task-state=-} plain\n', codes: [] })
  })

  it('still reads it into the mark of a task item', () => {
    expect(html('<ul><li data-task-state="x"><input type="checkbox"> t</li></ul>').source).toBe('- [x] t\n')
  })
})
