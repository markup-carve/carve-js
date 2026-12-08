import { parse } from '../../src/api.ts'
import { documentOf, type ImportDiagnostic, type ImportResult } from './kit.ts'

type Kind = 'atxHeading' | 'paragraph' | 'strong' | 'emphasis' | 'codeText' | 'link' | 'autolink' | 'definition'

function assessment(kind: Kind, sourceLine: number): ImportDiagnostic {
  return { code: `markdown-${kind === 'atxHeading' ? 'atx-heading' : kind === 'codeText' ? 'code-text' : kind}`,
    channel: 'import-assessment', severity: 'info', message: `${kind} assessed during GFM import`,
    foreignType: kind, sourceLine, fidelity: kind === 'definition' || kind === 'autolink' ? 'normalized' : 'preserved',
    confidence: 'exact' }
}

/** Return the closing delimiter of one unambiguous inline span. */
function span(input: string, at: number, mark: string): { end: number, body: string } | undefined {
  const end = input.indexOf(mark, at + mark.length)
  if (end < 0) return undefined
  const body = input.slice(at + mark.length, end)
  return /^[A-Za-z0-9_ ]+$/u.test(body) && !body.startsWith(' ') && !body.endsWith(' ')
    ? { end: end + mark.length, body } : undefined
}

/** A deliberately narrow scan. Any ambiguous GFM punctuation sends the document to the full hub. */
function paragraph(input: string, line: number, diagnostics: ImportDiagnostic[]): string | undefined {
  let output = ''
  for (let at = 0; at < input.length;) {
    const token = readInlineToken(input, at)
    if (token === undefined) return undefined
    output += token.source
    if (token.kind !== undefined) diagnostics.push(assessment(token.kind, line))
    at = token.end
  }
  return output
}

interface InlineToken { source: string, end: number, kind?: Kind }

function readInlineToken(input: string, at: number): InlineToken | undefined {
  const mark = input[at]
  if (mark === '!' && input[at + 1] === '[') return undefined
  if (mark === ':' && /[A-Za-z]/u.test(input[at + 1] ?? '')) return undefined
  if (mark === '*' || mark === '_' || mark === '`') return readPairedToken(input, at, mark)
  if (mark === '[') return readLinkToken(input, at)
  if (mark === '<') return readAutolinkToken(input, at)
  return mark !== undefined && /[A-Za-z0-9 ,.;:!?]/u.test(mark) ? { source: mark, end: at + 1 } : undefined
}

function readPairedToken(input: string, at: number, mark: '*' | '_' | '`'): InlineToken | undefined {
  if (input.startsWith('**', at)) {
    const found = span(input, at, '**')
    return found === undefined || !safeEmphasisBoundary(input, at, found.end) ? undefined
      : { source: `*${found.body}*`, end: found.end, kind: 'strong' }
  }
  const found = span(input, at, mark)
  if (found === undefined || mark !== '`' && !safeEmphasisBoundary(input, at, found.end)) return undefined
  return { source: mark === '`' ? input.slice(at, found.end) : `/${found.body}/`, end: found.end,
    kind: mark === '`' ? 'codeText' : 'emphasis' }
}

function safeEmphasisBoundary(input: string, start: number, end: number): boolean {
  return !/[A-Za-z0-9]/u.test(input[start - 1] ?? '') && !/[A-Za-z0-9]/u.test(input[end] ?? '')
}

function readLinkToken(input: string, at: number): InlineToken | undefined {
  const link = linkAt(input, at)
  return link === undefined ? undefined : { source: input.slice(at, link.end), end: link.end, kind: 'link' }
}

function readAutolinkToken(input: string, at: number): InlineToken | undefined {
  const end = input.indexOf('>', at + 1)
  if (end < 0 || !/^https?:\/\/[A-Za-z0-9./_-]+$/u.test(input.slice(at + 1, end))) return undefined
  return { source: input.slice(at, end + 1), end: end + 1, kind: 'autolink' }
}

function linkAt(input: string, at: number): { end: number } | undefined {
  const labelEnd = input.indexOf(']', at + 1)
  if (labelEnd < 0 || !/^[A-Za-z0-9 ]+$/u.test(input.slice(at + 1, labelEnd))) return undefined
  const opener = input[labelEnd + 1]
  const closer = opener === '(' ? ')' : opener === '[' ? ']' : undefined
  if (closer === undefined) return undefined
  const end = input.indexOf(closer, labelEnd + 2)
  if (end < 0) return undefined
  const target = input.slice(labelEnd + 2, end)
  const valid = closer === ')' ? /^https?:\/\/[A-Za-z0-9./_-]+$/u.test(target) : /^[A-Za-z0-9]+$/u.test(target)
  return valid ? { end: end + 1 } : undefined
}

function lineSource(input: string, line: number, diagnostics: ImportDiagnostic[]): string | undefined {
  const heading = /^(#{1,6}) ([A-Za-z0-9 ]+)$/u.exec(input)
  if (heading !== null) {
    diagnostics.push(assessment('atxHeading', line))
    return `${'='.repeat(heading[1]!.length)} ${heading[2]}`
  }
  if (/^\[[A-Za-z0-9]+\]: https?:\/\/[A-Za-z0-9./_-]+$/u.test(input)) {
    diagnostics.push(assessment('definition', line))
    return input
  }
  diagnostics.push(assessment('paragraph', line))
  return paragraph(input, line, diagnostics)
}

/** An unresolved reference is literal GFM text, so the direct link spelling would change it. */
function hasUnresolvedReference(input: string, lines: readonly string[]): boolean {
  const definitions = new Set(lines.flatMap((line) => {
    const match = /^\[([A-Za-z0-9]+)\]: https?:\/\/[A-Za-z0-9./_-]+$/u.exec(line)
    return match === null ? [] : [match[1]!.toLowerCase()]
  }))
  for (const match of input.matchAll(/\]\[([A-Za-z0-9]+)\]/gu)) {
    if (!definitions.has(match[1]!.toLowerCase())) return true
  }
  return false
}

/** Fast path for one-line GFM headings, prose and references with directly spellable content. */
export function simpleGfmProse(input: string): ImportResult | undefined {
  if (!input.endsWith('\n') || input.includes('\r') || input.startsWith('\n') || input.includes('\n\n\n')) return undefined
  const lines = input.slice(0, -1).split('\n')
  if (hasUnresolvedReference(input, lines)) return undefined
  const diagnostics: ImportDiagnostic[] = []
  const output: string[] = []
  for (let at = 0; at < lines.length; at++) {
    const source = lines[at] === '' ? '' : lineSource(lines[at]!, at + 1, diagnostics)
    if (source === undefined) return undefined
    output.push(source)
  }
  const source = `${output.join('\n')}\n`
  const parsed = parse(source, { positions: false })
  const children = parsed.children.map((node) => {
    if (node.type !== 'heading') return node
    const { generatedId: _generatedId, ...heading } = node
    return heading
  })
  return { source, tree: documentOf({ format: 'html', input, diagnostics: [] }, children), diagnostics }
}
