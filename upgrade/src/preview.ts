import { compareHtmlExact } from './compare.ts'
import { makeContext } from './context.ts'
import { html01, html02 } from './engines.ts'
import { type RegisteredExtension } from './extension-respell.ts'
import { explainEmptyRuns } from './html-transform.ts'
import { recordOf } from './report.ts'
import { lastLine } from './rules/lines.ts'
import { lineText } from './source.ts'
import { upgrade, type UpgradeResult } from './upgrade.ts'

/** A CLI preview can explain a refused rewrite without making it writable. */
export function previewUpgrade(source: string, registered: readonly RegisteredExtension[] = []): UpgradeResult {
  const result = upgrade(source, registered)
  if (result.check !== 'mismatch' || registered.length > 0 || !result.records.some((r) => r.entry === 'U-017')) return result
  const runs = result.records.flatMap(({ entry, range }) =>
    entry === 'U-439' && range !== undefined ? [source.slice(range.startOffset, range.endOffset)] : [])
  if (runs.length === 0 || !runs.every((run) => /^`+$/u.test(run))) return result

  const boundaries = quoteBoundaries(source, result)
  if (boundaries.size === 0) return result
  const marked = source.split('\n').map((line, index) => (boundaries.get(index + 1) ?? '') + line).join('\n')
  const candidate = upgrade(marked)
  if (candidate.check !== 'explained') return result
  const output = candidate.output
  const next = html02(output, false)
  const expected = explainEmptyRuns(html01(source), runs, next)
  if (!expected.applied.includes('U-439') || !compareHtmlExact(expected.html, next).equal) return result
  const records = result.records.filter((record) => record.entry !== 'upgrade-mismatch' && record.entry !== 'U-209')
  for (const line of boundaries.keys()) {
    records.push(recordOf('U-125', line, 'a marked blank keeps the following quote paragraph separate'))
  }
  records.push({ entry: 'upgrade-difference', class: 'summary', line: 0,
    message: 'U-439 explains the empty code spans in this preview. Writing would lose them.' })
  return { ...result, output, records, changed: output !== source, check: 'explained', previewOnly: true }
}

/** Insert only at adjacent paragraph boundaries in the original quote, before U-017 moves its first line. */
function quoteBoundaries(source: string, result: UpgradeResult): Map<number, string> {
  const boundaries = new Map<number, string>()
  const openers = new Set(result.records.filter((r) => r.entry === 'U-017').map((r) => r.line))
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const { visits, lines } = makeContext(source)
  for (const { node } of visits) {
    if (node.type !== 'block_quote' || !node.pos || !openers.has(node.pos.startLine)) continue
    const [first, second] = node.children ?? []
    if (first?.type !== 'paragraph' || second?.type !== 'paragraph' || !first.pos || !second.pos) continue
    if (second.pos.startLine !== lastLine(first.pos) + 1) continue
    const opener = lineText(lines, node.pos.startLine)
    const prefix = opener.slice(0, opener.lastIndexOf('>') + 1)
    if (prefix !== '') boundaries.set(second.pos.startLine, prefix + newline)
  }
  return boundaries
}
