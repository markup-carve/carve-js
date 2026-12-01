import { parse } from '../../src/api.ts'
import { documentOf, type ImportDiagnostic, type ImportResult } from './kit.ts'

/** A direct conversion for the unambiguous plain-text subset of GFM. Other syntax uses the full hub. */
export function simpleGfm(input: string): ImportResult | undefined {
  if (!input.startsWith('|') || !input.endsWith('\n') || input.includes('\r')) return undefined
  const lines = input.slice(0, -1).split('\n')
  if (lines.length === 0 || lines.some(line => line === '')) return undefined
  const diagnostics: ImportDiagnostic[] = []
  const source = tableSource(lines, diagnostics) ?? pipeParagraphSource(lines, diagnostics)
  if (source === undefined) return undefined
  const parsed = parse(source, { positions: false })
  return { source, document: documentOf({ format: 'html', input, diagnostics: [] }, parsed.children), diagnostics }
}

function assessment(type: 'table' | 'paragraph' | 'emphasis' | 'codeText', sourceLine: number): ImportDiagnostic {
  return { code: `markdown-${type === 'codeText' ? 'code-text' : type}`, channel: 'import-assessment',
    severity: 'info', message: `${type} assessed during GFM import`, foreignType: type,
    sourceLine, fidelity: 'preserved', confidence: 'exact' }
}

/** Reject metacharacters and paired delimiters whose Markdown or Carve reading may differ. */
function inlineSource(input: string, line: number, diagnostics: ImportDiagnostic[], pipes: boolean): string | undefined {
  let output = ''
  for (let at = 0; at < input.length;) {
    const char = input[at]!
    if (char === '*' || char === '`') {
      const span = simpleSpan(input, at, pipes)
      if (span === undefined) return undefined
      output += span.value
      diagnostics.push(assessment(span.type, line))
      at = span.end
      continue
    }
    if (!plain(char, pipes)) return undefined
    output += char
    at++
  }
  return output
}

function simpleSpan(input: string, at: number, pipes: boolean):
  { value: string, end: number, type: 'emphasis' | 'codeText' } | undefined {
  const char = input[at]!
  const end = input.indexOf(char, at + 1)
  if (end <= at + 1) return undefined
  const body = input.slice(at + 1, end)
  const boundary = (value: string | undefined): boolean => value === undefined || value === ' ' || pipes && value === '|'
  if (body.startsWith(' ') || body.endsWith(' ') || !plain(body, false)
    || !boundary(input[at - 1]) || !boundary(input[end + 1])) return undefined
  return { value: char === '*' ? `/${body}/` : input.slice(at, end + 1), end: end + 1,
    type: char === '*' ? 'emphasis' : 'codeText' }
}

function plain(value: string, pipes: boolean): boolean {
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at)
    if (code === 32 || code >= 48 && code <= 57 || code >= 65 && code <= 90 || code >= 97 && code <= 122) continue
    if (pipes && (code === 124 || code === 61)) continue
    return false
  }
  return true
}

function cells(line: string, columns?: number): string[] | undefined {
  if (!line.startsWith('|') || !line.endsWith('|')) return undefined
  const entries = line.slice(1, -1).split('|').map(cell => cell.trim())
  return entries.length > 0 && (columns === undefined || entries.length === columns) && entries.every(Boolean)
    ? entries : undefined
}

function tableSource(lines: string[], diagnostics: ImportDiagnostic[]): string | undefined {
  if (lines.length < 2) return undefined
  const header = cells(lines[0]!)
  const delimiter = header === undefined ? undefined : cells(lines[1]!, header.length)
  if (header === undefined || delimiter === undefined || !delimiter.every(cell => /^-{3,}$/u.test(cell))) return undefined
  diagnostics.push(assessment('table', 1))
  const output: string[] = []
  for (let at = 0; at < lines.length; at++) {
    if (at === 1) continue
    const row = tableRowSource(lines[at]!, header.length, at === 0, at + 1, diagnostics)
    if (row === undefined) return undefined
    output.push(row)
  }
  return `${output.join('\n')}\n`
}

function tableRowSource(line: string, columns: number, header: boolean, sourceLine: number,
  diagnostics: ImportDiagnostic[]): string | undefined {
  const row = cells(line, columns)
  if (row === undefined) return undefined
  const converted: string[] = []
  for (const cell of row) {
    const value = inlineSource(cell, sourceLine, diagnostics, false)
    if (value === undefined) return undefined
    converted.push(value)
  }
  return `|${header ? '= ' : ' '}${converted.join(header ? ' |= ' : ' | ')} |`
}

function pipeParagraphSource(lines: string[], diagnostics: ImportDiagnostic[]): string | undefined {
  if (!lines.every(line => line.startsWith('|') && line.endsWith('|') && safePipeMarks(line))) return undefined
  diagnostics.length = 0
  diagnostics.push(assessment('paragraph', 1))
  const output: string[] = []
  for (let at = 0; at < lines.length; at++) {
    const value = inlineSource(lines[at]!, at + 1, diagnostics, true)
    if (value === undefined) return undefined
    output.push(`\\${value}`)
  }
  return `${output.join('\n')}\n`
}

function safePipeMarks(line: string): boolean {
  for (let at = line.indexOf('='); at !== -1; at = line.indexOf('=', at + 1)) {
    if (line[at - 1] !== '|' || line[at + 1] !== ' ') return false
  }
  return true
}
