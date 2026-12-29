// C2-T-062: compact rule-oriented lint summary shared with carve-mcp.
import catalog from '../data/lint-rules.json' with { type: 'json' }
import ahead from '../data/lint-rules-ahead.json' with { type: 'json' }
import guidance from '../data/lint-guidance.json' with { type: 'json' }

export interface SummaryFinding {
  code: string
  line: number
  column: number
  file?: string
}

const rules = new Map([...catalog.rules, ...ahead.rules].map((rule) => [rule.id, rule]))
const guidanceByRule: Record<string, string> = guidance

function shortGuidance(message: string, rule: string): string {
  const verbs = new Set([
    'use', 'change', 'add', 'remove', 'link', 'check', 'give', 'write', 'close', 'escape',
    'replace', 'rename', 'move', 'make', 'set', 'mark', 'wrap', 'enable', 'disable',
    'open', 'delete', 'quote', 'separate', 'indent', 'correct', 'specify', 'choose',
  ])
  const remedy = message.trim().split(/[.;]\s+/).reverse()
    .find((sentence) => verbs.has(sentence.trim().split(/\s+/)[0]!.toLowerCase()))
  const line = remedy && !remedy.includes('${')
    ? remedy.trim().replace(/\s+/g, ' ')
    : `Check ${rule} at the listed positions against its clause.`
  const chars = Array.from(line)
  return chars.length <= 160 ? line : `${chars.slice(0, 76).join('')} ... ${chars.slice(-76).join('')}`
}

function escapePathChar(char: string): string {
  if (char === '\\') return '\\\\'
  if (char === '\n') return '\\n'
  if (char === '\r') return '\\r'
  if (char === '\t') return '\\t'
  const code = char.codePointAt(0)!
  const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x61c
    || (code >= 0x200e && code <= 0x200f) || (code >= 0x2028 && code <= 0x202e)
    || (code >= 0x2066 && code <= 0x2069)
  return control ? `\\u${code.toString(16).toUpperCase().padStart(4, '0')}` : char
}

function shortPath(path: string): string {
  const chars = Array.from(Array.from(path, escapePathChar).join(''))
  return chars.length <= 80 ? chars.join('') : `${chars.slice(0, 25).join('')}...${chars.slice(-50).join('')}`
}

function groupFindings(findings: readonly SummaryFinding[]): Map<string, SummaryFinding[]> {
  const grouped = new Map<string, SummaryFinding[]>()
  for (const finding of findings) {
    const group = grouped.get(finding.code) ?? []
    group.push(finding)
    grouped.set(finding.code, group)
  }
  return grouped
}

function groupRow(name: string, entries: readonly SummaryFinding[]): string {
  const rule = rules.get(name)
  const clauses = rule?.clauses?.join(', ') || 'clause unavailable'
  const template = rule?.messages?.[0]
  const trusted = typeof template === 'string' ? template : template?.text ?? ''
  const fix = guidanceByRule[name] ?? shortGuidance(trusted, name)
  const positions = entries.slice(0, 8)
    .map((entry) => `${entry.file ? `${shortPath(entry.file)}:` : ''}${entry.line}:${entry.column}`).join(', ')
  const suffix = entries.length > 8 ? `, +${entries.length - 8} more` : ''
  return `${name} (${entries.length}) [${clauses}]\n  Fix: ${fix}\n  At: ${positions}${suffix}`
}

export function lintSummary(findings: readonly SummaryFinding[]): string {
  if (findings.length === 0) return 'No lint findings.'
  const grouped = groupFindings(findings)
  const names = [...grouped.keys()].sort()
  const count = findings.length
  const lines = [`${count} lint finding${count === 1 ? '' : 's'} across ${names.length} rule${names.length === 1 ? '' : 's'}.`]
  let shown = 0
  for (const name of names) {
    const row = groupRow(name, grouped.get(name)!)
    if (shown === 20 || Buffer.byteLength(lines.join('\n'), 'utf8') + 1 + Buffer.byteLength(row, 'utf8') > 3900) break
    lines.push(row)
    shown++
  }
  if (shown < names.length) lines.push(`Truncated: ${names.length - shown} rules omitted.`)
  return lines.join('\n')
}
