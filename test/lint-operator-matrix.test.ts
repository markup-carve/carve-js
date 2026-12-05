import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'
import { generateOperatorMatrix } from '../lint/generate-data-tables.ts'

const root = join(import.meta.dirname, '..')
const model = readFileSync(join(root, 'data/lint-model.json'), 'utf8')
const matrix = readFileSync(join(root, 'test/lint-operator-matrix.json'), 'utf8')
interface MatrixCase {
  id: string
  record: Record<string, unknown>
  source?: string
  records?: { block?: Record<string, unknown>[], id?: Record<string, unknown>[] }
  expected: unknown
}
const cases = (JSON.parse(matrix) as { cases: MatrixCase[] }).cases

it('executes all 69 shared lint operator cases through generated expressions', async () => {
  const result = await build({
    stdin: { contents: generateOperatorMatrix(model, matrix), resolveDir: join(root, 'lint'), sourcefile: 'operator-matrix.ts',
      loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', target: 'node20',
  })
  const code = result.outputFiles?.[0]?.text
  if (code === undefined) throw new Error('operator matrix bundle is empty')
  const generated = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as {
    MATRIX_RUNS: ((record: unknown, context: unknown) => unknown)[]
    useRecords: (block: unknown[], inline: unknown[], id: () => unknown[]) => void
  }
  expect(generated.MATRIX_RUNS).toHaveLength(69)
  for (const [index, entry] of cases.entries()) {
    generated.useRecords(entry.records?.block ?? [], [], () => entry.records?.id ?? [])
    const result = generated.MATRIX_RUNS[index]?.(entry.record, { source: entry.source ?? '', options: {} })
    expect(result, entry.id).toEqual(
      typeof entry.expected === 'object' && entry.expected !== null && 'absent' in entry.expected
        ? undefined : entry.expected,
    )
  }
})
