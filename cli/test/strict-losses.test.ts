import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'

function render(input: string, ...args: string[]) {
  return spawnSync(process.execPath, [join(import.meta.dirname, '../main.ts'), 'render', '--report-losses', '-', ...args],
    { input, encoding: 'utf8' })
}

it('promotes only retained render losses for both output channels (carve#8386)', () => {
  const input = '`c`{=latex}'
  const strict = render(input, '--strict-losses')
  expect(strict).toMatchObject({ status: 1, stdout: '' })
  expect(strict.stderr).toContain('<stdin>:1:1: error raw-format-dropped')
  expect(strict.stderr).toContain('"severity": "error"')
  expect(render(input).stderr).toContain('warning raw-format-dropped')
  expect(render(input, '--strict-losses', '--allow-loss', 'raw-format-dropped').status).toBe(0)
  const capped = render(input, '--strict-losses', '--max-render-losses', '0')
  expect(capped.status).toBe(1)
  expect(capped.stderr).toContain('"suppressed": 1')
  expect(capped.stderr).not.toContain('raw-format-dropped')
})

it('promotes export losses through the same gate', () => {
  const result = render('::: x\nz\n:::', '--to', 'markdown', '--strict-losses')
  expect(result.stderr).toContain('error markdown-container-flattened')
  expect(result.stderr).toContain('"severity": "error"')
})
