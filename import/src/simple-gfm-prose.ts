import { parse } from '../../src/api.ts'
import { divRunLength, termMarkEnd } from '../../src/lines.ts'
import { documentOf, type ImportDiagnostic, type ImportResult } from './kit.ts'

type Kind = 'atxHeading' | 'paragraph' | 'strong' | 'emphasis' | 'codeText' | 'codeFenced'
  | 'listUnordered' | 'link' | 'autolink' | 'definition'

const KIND_CODE = {
  atxHeading: 'markdown-atx-heading', paragraph: 'markdown-paragraph', strong: 'markdown-strong',
  emphasis: 'markdown-emphasis', codeText: 'markdown-code-text', codeFenced: 'markdown-code-fenced',
  listUnordered: 'markdown-list-unordered', link: 'markdown-link', autolink: 'markdown-autolink',
  definition: 'markdown-definition',
} satisfies Record<Kind, ImportDiagnostic['code']>

function assessment(kind: Kind, sourceLine: number): ImportDiagnostic {
  return { code: KIND_CODE[kind],
    channel: 'import-assessment', severity: 'info', message: `${kind} assessed during GFM import`,
    foreignType: kind, sourceLine, fidelity: kind === 'definition' || kind === 'autolink' ? 'normalized' : 'preserved',
    confidence: 'exact' }
}

/** Return the closing delimiter of one unambiguous inline span. */
function span(input: string, at: number, mark: string): { end: number, body: string } | undefined {
  const end = input.indexOf(mark, at + mark.length)
  if (end < 0) return undefined
  const body = input.slice(at + mark.length, end)
  const safe = mark === '`' ? /^[A-Za-z0-9 _().-]+$/u.test(body) : /^[A-Za-z0-9 ]+$/u.test(body)
  return safe && !body.startsWith(' ') && !body.endsWith(' ')
    ? { end: end + mark.length, body } : undefined
}

/** A deliberately narrow scan. Any ambiguous GFM punctuation sends the document to the full hub. */
function paragraph(input: string, line: number, diagnostics: ImportDiagnostic[]): string | undefined {
  if (input.trim() !== input || /^(?:\.|[A-Za-z0-9]+[.)])(?: |$)/u.test(input) || /www\./iu.test(input)
    || input.includes('...') || input.includes('!`')) return undefined
  let output = ''
  for (let at = 0; at < input.length;) {
    const token = readInlineToken(input, at)
    if (token === undefined) return undefined
    if (token.kind !== undefined && /[*_`\[<]/u.test(input[token.end] ?? '')) return undefined
    output += token.source
    if (token.kind !== undefined) diagnostics.push(assessment(token.kind, line))
    at = token.end
  }
  // A term or div can open even on an item marker line.
  if (output.startsWith('::') && opensColonBlock(output)) {
    return `\\${output}`
  }
  return output
}

function opensColonBlock(line: string): boolean {
  return termMarkEnd(line, 0, line.length) >= 0 || divRunLength(line, 0, line.length) > 0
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
    const marker = heading[1]
    const title = heading[2]
    if (marker === undefined || title === undefined || title.trim() !== title || title.includes('  ')) return undefined
    diagnostics.push(assessment('atxHeading', line))
    return `${'='.repeat(marker.length)} ${title}`
  }
  if (/^\[[A-Za-z0-9]+\]: https?:\/\/[A-Za-z0-9./_-]+$/u.test(input)) {
    diagnostics.push(assessment('definition', line))
    return input
  }
  diagnostics.push(assessment('paragraph', line))
  return paragraph(input, line, diagnostics)
}

/** Only complete fences and simple tight lists can bypass the HTML hub. */
function multilineSource(block: string, line: number, diagnostics: ImportDiagnostic[]): string | undefined {
  if (!/[\u0000\uD800-\uDFFF]/u.test(block) && /^```[A-Za-z0-9]*\n(?:[^\n]*\n)+```$/u.test(block) &&
      !block.slice(4, -3).includes('```')) {
    diagnostics.push(assessment('codeFenced', line))
    return block
  }
  const lines = block.split('\n')
  if (lines.length < 2 || !lines.every((part) => part.startsWith('- '))) return undefined
  const output: string[] = []
  diagnostics.push(assessment('listUnordered', line))
  for (let at = 0; at < lines.length; at++) {
    const content = lines[at]?.slice(2)
    if (content === undefined || content === '' || content.startsWith(' ') || content.endsWith(' ')) return undefined
    diagnostics.push(assessment('paragraph', line + at))
    const source = paragraph(content, line + at, diagnostics)
    if (source === undefined) return undefined
    output.push(`- ${source}`)
  }
  return output.join('\n')
}

/** An unresolved reference is literal GFM text, so the direct link spelling would change it. */
function hasUnresolvedReference(input: string, lines: readonly string[]): boolean {
  const definitions = new Map<string, string>()
  for (const line of lines) {
    const match = /^\[([A-Za-z0-9]+)\]: https?:\/\/[A-Za-z0-9./_-]+$/u.exec(line)
    if (match === null) continue
    const label = match[1]
    if (label === undefined) return true
    const key = label.toLowerCase()
    if (label !== key || definitions.has(key)) return true
    definitions.set(key, label)
  }
  for (const match of input.matchAll(/\]\[([A-Za-z0-9]+)\]/gu)) {
    const label = match[1]
    if (label === undefined) return true
    if (label !== label.toLowerCase() || definitions.get(label) !== label) return true
  }
  return false
}

/** Fast path for one-line GFM headings, prose and references with directly spellable content. */
export function simpleGfmProse(input: string): ImportResult | undefined {
  if (!input.endsWith('\n') || input.includes('\r') || input.startsWith('\n') || input.includes('\n\n\n')) return undefined
  const blocks = input.replace(/\n+$/u, '').split('\n\n')
  if (hasUnresolvedReference(input, blocks)) return undefined
  // Separate list blocks can be one loose list, even across a reference definition moved below the body.
  if (blocks.filter(block => block.startsWith('- ')).length > 1) return undefined
  const diagnostics: ImportDiagnostic[] = []
  const body: string[] = []
  const definitions: string[] = []
  let line = 1
  for (const block of blocks) {
    if (block === undefined) return undefined
    const source = block.includes('\n') ? multilineSource(block, line, diagnostics) : lineSource(block, line, diagnostics)
    if (source === undefined) return undefined
    if (/^\[[A-Za-z0-9]+\]: https?:\/\//u.test(block)) definitions.push(source)
    else body.push(source)
    line += block.split('\n').length + 1
  }
  const source = `${body.concat(definitions).join('\n\n')}\n`
  const parsed = parse(source, { positions: false })
  const children = parsed.children.map((node) => {
    if (node.type !== 'heading') return node
    const { generatedId: _generatedId, ...heading } = node
    return heading
  })
  return { source, tree: documentOf({ format: 'html', input, diagnostics: [] }, children), diagnostics }
}
