import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { parseArgs } from '../flags.ts'
import { run } from '../run.ts'
import * as source from '../source-input.ts'

it('renders files and resolves includes without a second CLI decode or empty diagnostic writes', () => {
  const dir = join(import.meta.dirname, 'fixtures', 'render-default')
  const decode = vi.spyOn(source, 'lenientText')
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  try {
    expect(run(parseArgs([join(dir, 'plain.crv'), join(dir, 'included.crv')]))).toBe(0)
    expect(output.mock.calls.map(([chunk]) => chunk)).toEqual(['<p>x 中 e\u0301</p>\n', '<p>x 中 e\u0301</p>\n'])
    expect(decode).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  } finally {
    errors.mockRestore()
    output.mockRestore()
    decode.mockRestore()
  }
})
