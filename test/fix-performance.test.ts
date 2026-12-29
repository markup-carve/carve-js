import { describe, expect, it } from 'vitest'
import { readClauseCases } from '../scripts/clause-cases.ts'
import { fix } from '../public/index.ts'

interface ClauseCase { id: string, kind: string, input?: string }
const lintCases = readClauseCases<ClauseCase>().filter((row) => row.kind === 'lint' && typeof row.input === 'string')

function document(seeds: readonly string[], size: number): string {
  let source = ''
  for (let at = 0; source.length < size; at++) source += seeds[at % seeds.length]
  return source.slice(0, size)
}

const shapes: readonly [string, readonly string[]][] = [
  ['repeated collisions', ['**_x_**\n']],
  ['varied generated lines', ['**_x_**\n', '## Heading ##\n', '+ item\n', '~~abc~~ and _def_\n',
    '> **strong** and _em_\n', 'plain words here\n']],
  ['concatenated lint clauses', lintCases.map((row) => row.input!)],
]

describe('fix performance smoke', () => {
  for (const [name, seeds] of shapes) {
    it(`finishes a 32 KB ${name} document within the smoke budget`, () => {
      const source = document(seeds, 32 * 1024)
      const started = process.cpuUsage()
      const result = fix(source)
      expect(result.output.length).toBeGreaterThan(0)
      // CPU time keeps the guard useful when CI shares a busy host. The optimized
      // wall-clock target is measured separately on the built distribution.
      const used = process.cpuUsage(started)
      expect((used.user + used.system) / 1_000).toBeLessThan(10_000)
    }, 60_000)
  }

  it('does not start over for every part of a 32 KB document that ten passes cannot finish', () => {
    const source = document(['+ + ```diff\n    + added\n    ```\n\n'], 32 * 1024)
    const started = process.cpuUsage()
    expect(fix(source, { rules: { 'djot-plus-bullet': 'on' } }).output).toBe(source)
    const used = process.cpuUsage(started)
    expect((used.user + used.system) / 1_000).toBeLessThan(20_000)
  }, 60_000)
})
