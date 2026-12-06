import { expect, it } from 'vitest'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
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

it.each([shortest[0], shortest[1], shortest[3]])('keeps post-bulk repairs for %j', (source) => {
  expect(writeWithDiagnostics(parse(source)).diagnostics.filter((entry) => entry.channel === 'render-loss')).toEqual([])
})

it.each([shortest[2], shortest[4], shortest[5]])('reports a C2-W-117 source-less loss for %j', (source) => {
  expect(checkStageBGates(source).loss).toContain('structure-unspellable')
})
