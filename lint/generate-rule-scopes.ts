import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface RuleRow { id: string, channel?: string, status: string, scope?: string, messages?: readonly (string | { text: string })[] }

export function generateRuleScopes(json: string): string {
  const data: { rules: RuleRow[] } = JSON.parse(json)
  const rows = data.rules
    .filter((row) => row.channel === 'lint' && row.status !== 'retired')
  const lines = ['// Generated from data/lint-rules.json by lint/generate-rule-scopes.ts.',
    'import { type RuleId } from "./catalog.ts"',
    'export type RuleScope = "block" | "neighbor" | "document"',
    'export const RULE_SCOPES: Readonly<Record<RuleId, RuleScope>> = {']
  for (const row of rows) {
    if (row.scope !== 'block' && row.scope !== 'neighbor' && row.scope !== 'document') throw Error(`scope missing: ${row.id}`)
    lines.push(`  ${JSON.stringify(row.id)}: ${JSON.stringify(row.scope)},`)
  }
  lines.push('}', 'export const LINE_NUMBER_MESSAGES: ReadonlySet<RuleId> = new Set([',
    ...rows.filter((row) => row.messages?.some((message) =>
      (typeof message === 'string' ? message : message.text).includes('${line}')))
      .map((row) => `  ${JSON.stringify(row.id)},`),
    '])', '')
  return lines.join('\n')
}

if (process.argv[1] === import.meta.filename) {
  const root = join(import.meta.dirname, '..')
  const json = readFileSync(join(root, 'data/lint-rules.json'), 'utf8')
  const file = join(import.meta.dirname, 'rule-scopes.ts')
  const generated = generateRuleScopes(json)
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== generated) throw Error('lint rule scopes are stale')
  } else writeFileSync(file, generated)
}
