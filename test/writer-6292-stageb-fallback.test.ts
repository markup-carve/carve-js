import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'
import { checkStageBGates } from './support/writer-stageb-gates.ts'

// The six remaining random-gate inputs printed after the first Stage B repairs.
const loggedInputs = [
  'x{\\/[^|\\_[^/}@\\]',
  'x\\`/}:n[\\]\\_\\`[(\\`',
  'x\\`(/u)\\/`a`\\\\`\\^/}=}',
  'x^[[^\\+-%%\\]',
  "x/}*{*'\\=(/u)\\*}\\/",
  'x\\/{/\\`\\/}`\\',
] as const

const shortest = [
  '\\/[^[/\\]',
  '\\`:n[\\]\\`(`',
  '\\`/)\\/`\\/',
  '^[[^\\+-\\]',
  '{*/\\*}\\/',
  '{/\\`\\/}`',
] as const

it.each([...loggedInputs, ...shortest])('checks Stage B input %j with diagnostics', (source) => {
  const formatted = formatWithDiagnostics(source)
  expect(formatted.diagnostics.filter((entry) => entry.channel === 'render-loss')).toEqual([])
  expect(checkStageBGates(source).failure).toBeNull()
})

// carve#7872 (ruling B): the kind rescue of C2-W-088 writes the source-less tree without loss.
it.each(shortest)('writes the source-less tree of %j without loss', (source) => {
  expect(checkStageBGates(source)).toEqual({ failure: null, loss: null, refused: false })
})
