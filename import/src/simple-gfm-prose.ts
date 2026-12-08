import { parse } from '../../src/api.ts'
import { documentOf, type ImportDiagnostic, type ImportResult } from './kit.ts'

type Kind = 'atxHeading' | 'paragraph' | 'strong' | 'emphasis' | 'codeText' | 'link' | 'definition'

function assessment(kind: Kind, sourceLine: number): ImportDiagnostic {
  return { code: `markdown-${kind === 'atxHeading' ? 'atx-heading' : kind === 'codeText' ? 'code-text' : kind}`,
    channel: 'import-assessment', severity: 'info', message: `${kind} assessed during GFM import`,
    foreignType: kind, sourceLine, fidelity: kind === 'definition' ? 'normalized' : 'preserved', confidence: 'exact' }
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
  if (input.startsWith('**', at)) {
    const found = span(input, at, '**')
    return found === undefined ? undefined : { source: `*${found.body}*`, end: found.end, kind: 'strong' }
  }
  if (mark === '*' || mark === '`') {
    const found = span(input, at, mark)
    if (found === undefined) return undefined
    return { source: mark === '*' ? `/${found.body}/` : input.slice(at, found.end), end: found.end,
      kind: mark === '*' ? 'emphasis' : 'codeText' }
  }
  if (mark === '[') {
    const link = linkAt(input, at)
    return link === undefined ? undefined : { source: input.slice(at, link.end), end: link.end, kind: 'link' }
  }
  return mark !== undefined && /[A-Za-z0-9 ,.;:!?]/u.test(mark) ? { source: mark, end: at + 1 } : undefined
}

function linkAt(input: string, at: number): { end: number } | undefined {
  const rest = input.slice(at)
  const direct = /^\[[A-Za-z0-9 ]+\]\(https?:\/\/[A-Za-z0-9./_-]+\)/u.exec(rest)
  if (direct !== null) return { end: at + direct[0].length }
  const reference = /^\[[A-Za-z0-9 ]+\]\[[A-Za-z0-9]+\]/u.exec(rest)
  return reference === null ? undefined : { end: at + reference[0].length }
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

/** Fast path for one-line GFM headings, prose and references with directly spellable content. */
export function simpleGfmProse(input: string): ImportResult | undefined {
  if (!input.endsWith('\n') || input.includes('\r') || input.startsWith('\n') || input.includes('\n\n\n')) return undefined
  const lines = input.slice(0, -1).split('\n')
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
