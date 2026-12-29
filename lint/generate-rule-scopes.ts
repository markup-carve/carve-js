import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMain } from '../scripts/is-main.mjs'
import { catalogRows } from './ahead.ts'

interface RuleRow { id: string, channel?: string, status: string, messages?: readonly (string | { text: string })[] }
type RuleScope = 'block' | 'neighbor' | 'document'
interface ScopeRow { id: string, scope: RuleScope }

export function generateRuleScopes(json: string, scopesJson: string, ahead: string): string {
  const scopes = JSON.parse(scopesJson) as { rules: ScopeRow[] }
  const rows = catalogRows<RuleRow>(json, ahead)
    .filter((row) => row.channel === 'lint' && row.status !== 'retired')
  const scopeById = new Map(scopes.rules.map((row) => [row.id, row.scope]))
  if (scopeById.size !== rows.length || scopes.rules.length !== rows.length) throw Error('rule scope count differs from lint catalog')
  const lines = ['// Generated from data/lint-rule-scopes.json by lint/generate-rule-scopes.ts.',
    'import { type RuleId } from "./catalog.ts"',
    'export type RuleScope = "block" | "neighbor" | "document"',
    'export const RULE_SCOPES: Readonly<Record<RuleId, RuleScope>> = {']
  for (const row of rows) {
    const scope = scopeById.get(row.id)
    if (scope !== 'block' && scope !== 'neighbor' && scope !== 'document') throw Error(`scope missing: ${row.id}`)
    lines.push(`  ${JSON.stringify(row.id)}: ${JSON.stringify(scope)},`)
  }
  lines.push('}', 'export const LINE_NUMBER_MESSAGES: ReadonlySet<RuleId> = new Set([',
    ...rows.filter((row) => row.messages?.some((message) =>
      (typeof message === 'string' ? message : message.text).includes('${line}')))
      .map((row) => `  ${JSON.stringify(row.id)},`),
    '])', '')
  return lines.join('\n')
}

if (isMain(import.meta.url)) {
  const root = join(import.meta.dirname, '..')
  const json = readFileSync(join(root, 'data/lint-rules.json'), 'utf8')
  const scopesJson = readFileSync(join(root, 'data/lint-rule-scopes.json'), 'utf8')
  const file = join(import.meta.dirname, 'rule-scopes.ts')
  const generated = generateRuleScopes(json, scopesJson, readFileSync(join(root, 'data/lint-rules-ahead.json'), 'utf8'))
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== generated) throw Error('lint rule scopes are stale')
  } else writeFileSync(file, generated)
}
