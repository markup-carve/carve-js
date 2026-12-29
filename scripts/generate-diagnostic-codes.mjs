import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const rules = ['lint-rules.json', 'lint-rules-ahead.json']
  .flatMap((name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8')).rules)
const extra = JSON.parse(readFileSync(new URL('../data/diagnostic-extra-codes.json', import.meta.url), 'utf8'))
const codes = [...new Set([...rules.filter((row) => row.channel !== undefined).map((row) => row.id), ...extra.codes])].sort()
const output = [
  '// Generated from data/lint-rules.json, data/lint-rules-ahead.json and data/diagnostic-extra-codes.json. Do not edit.',
  'export const DIAGNOSTIC_CODES = [',
  ...codes.map((code) => `  ${JSON.stringify(code)},`),
  '] as const',
  'export type DiagnosticCode = typeof DIAGNOSTIC_CODES[number]',
  'const CODE_SET: ReadonlySet<string> = new Set(DIAGNOSTIC_CODES)',
  'export function isDiagnosticCode(value: string): value is DiagnosticCode {',
  '  return CODE_SET.has(value)',
  '}',
  '',
].join('\n')
const path = fileURLToPath(new URL('../src/diagnostic-codes.ts', import.meta.url))
if (process.argv.includes('--check')) {
  if (readFileSync(path, 'utf8') !== output) throw new Error('diagnostic codes are out of date')
} else {
  writeFileSync(path, output)
}
