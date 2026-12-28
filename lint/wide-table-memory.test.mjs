import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// A heap limit, not a reading of the resident set: that one depends on when the collector runs, so on the load.
function lintWithinHeap(bytes, heapMiB) {
  const script = `import { lint } from './lint/lint.ts'; if (lint('|'.repeat(${bytes})).length !== 0) process.exit(1);`
  const run = spawnSync(process.execPath,
    [`--max-old-space-size=${heapMiB}`, '--import', 'tsx', '--input-type=module', '-e', script],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000 })
  expect(run.status, `${bytes} bytes with ${heapMiB} MiB: ${run.signal ?? ''} ${run.stderr}`).toBe(0)
}

describe('plain cells in a wide pipe table', () => {
  // Before the cell state was released, these needed over 80 and over 128 MiB; they need about 40 and 56 now.
  it.each([[65_536, 64], [131_072, 88]])('lints %i pipes within a heap of %i MiB', (bytes, heapMiB) => {
    lintWithinHeap(bytes, heapMiB)
  }, 120_000)
})
