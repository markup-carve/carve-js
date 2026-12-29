import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMain } from '../scripts/is-main.mjs'
import { catalogRows } from './ahead.ts'

interface RuleRow {
  id: string
  severity: string
  channel?: string
  status: string
  default?: string
  messages?: (string | { when: string, text: string })[]
}

function messageLines(value: string): string[] {
  const chunks: string[] = []
  for (let at = 0; at < value.length; at += 68) chunks.push(JSON.stringify(value.slice(at, at + 68)))
  if (chunks.length === 0) chunks.push('""')
  return chunks.length === 1 ? [`    ${chunks[0]},`] : [
    '    [', ...chunks.map((chunk) => `      ${chunk},`), "    ].join(''),",
  ]
}

/** C2-W-106: generate the catalog from the copied specification table and its rows newer than the pin. */
export function generateCatalog(json: string, ahead: string): string {
  const rows = catalogRows<RuleRow>(json, ahead).filter((row) =>
    row.channel === 'lint' && row.messages !== undefined)
  const lines = ['// C2-W-106: generated from data/lint-rules.json and data/lint-rules-ahead.json by lint/generate-catalog.ts. Do not edit.',
    'export const CATALOG = {']
  for (const row of rows) {
    lines.push(`  ${JSON.stringify(row.id)}: { ${row.status === 'void' ? 'status: "void", ' : ''}severity: ${JSON.stringify(row.severity)}, ` +
      `default: ${row.default === undefined ? 'undefined' : JSON.stringify(row.default)}, messages: [`)
    for (const message of row.messages ?? []) lines.push(...messageLines(typeof message === 'string' ? message : message.text))
    lines.push('  ], conditions: [')
    for (const message of row.messages ?? []) {
      lines.push(...messageLines(typeof message === 'string' ? '' : message.when))
    }
    lines.push('  ] },')
  }
  lines.push('} as const', '', 'export type RuleId = keyof typeof CATALOG', '')
  return lines.join('\n')
}

if (isMain(import.meta.url)) {
  const root = join(import.meta.dirname, '..')
  const source = readFileSync(join(root, 'data/lint-rules.json'), 'utf8')
  writeFileSync(join(import.meta.dirname, 'catalog.ts'), generateCatalog(source, readFileSync(join(root, 'data/lint-rules-ahead.json'), 'utf8')))
}
