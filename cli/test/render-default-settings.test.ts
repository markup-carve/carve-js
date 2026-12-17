import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import * as options from '../../src/options.ts'
import { parseArgs } from '../flags.ts'
import { run } from '../run.ts'

it('reuses default render settings without sharing flags or file resolvers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'carve-settings-'))
  const plain = join(dir, 'plain.crv')
  const included = join(dir, 'included.crv')
  writeFileSync(plain, 'x 中 e\u0301\n')
  writeFileSync(included, '{{ plain.crv }}\n')

  const read = vi.spyOn(options, 'readOptions')
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  try {
    expect(run(parseArgs([plain, plain]))).toBe(0)
    expect(read.mock.calls.filter(([, stage]) => stage === 'render')).toHaveLength(1)
    expect(run(parseArgs(['render', '--source-lines', plain]))).toBe(0)
    expect(run(parseArgs([included, plain]))).toBe(0)
    expect(read.mock.calls.filter(([, stage]) => stage === 'render')).toHaveLength(3)
    const html = '<p>x 中 e\u0301</p>\n'
    expect(output.mock.calls.map(([chunk]) => chunk)).toEqual([
      html, html, '<p data-source-line="1">x 中 e\u0301</p>\n', html, html,
    ])
  } finally {
    output.mockRestore()
    read.mockRestore()
  }
})
