import { compareHtmlExact } from './compare.ts'
import { makeContext } from './context.ts'
import { html01, html02 } from './engines.ts'
import { type RegisteredExtension } from './extension-respell.ts'
import { explainEmptyRuns } from './html-transform.ts'
import { recordOf, type ReportRecord } from './report.ts'
import { lastLine } from './rules/lines.ts'
import { lineOf, lineStart, lineText, readLines } from './source.ts'
import { upgrade, type UpgradeResult } from './upgrade.ts'

/** A CLI preview can explain a refused rewrite without making it writable. */
export function previewUpgrade(source: string, registered: readonly RegisteredExtension[] = []): UpgradeResult {
  const result = upgrade(source, registered)
  if (result.check === 'pass' || !result.records.some((r) => r.entry === 'U-017')) return result
  const runs = result.records.flatMap(({ entry, range }) =>
    entry === 'U-439' && range !== undefined ? [source.slice(range.startOffset, range.endOffset)] : [])
  if (!runs.some((run) => /^`+$/u.test(run))) return result

  const plan = new QuotePreview(source, result)
  if (result.check === 'explained') return plan.attachedLoss ? { ...result, previewOnly: true } : result
  if (registered.length > 0 || plan.boundaries.size === 0) return result
  const candidate = upgrade(plan.marked)
  if (candidate.check !== 'explained') return result
  const next = html02(candidate.output, false)
  const expected = explainEmptyRuns(html01(source), runs, next)
  if (!expected.applied.includes('U-439') || !compareHtmlExact(expected.html, next).equal) return result
  const records = candidate.records.map((record) => plan.originalRecord(record))
  for (const line of plan.boundaries.keys()) {
    records.push(recordOf('U-125', line, 'a marked blank keeps the following quote paragraph separate'))
  }
  return { ...candidate, records, changed: candidate.output !== source, previewOnly: true }
}

/** Insert only at adjacent paragraph boundaries in the original quote, before U-017 moves its first line. */
class QuotePreview {
  readonly boundaries = new Map<number, string>()
  readonly marked: string
  readonly attachedLoss: boolean
  private readonly originalLines: number[] = [0]
  private readonly before
  private readonly after

  constructor(source: string, result: UpgradeResult) {
    const openers = new Set(result.records.filter((r) => r.entry === 'U-017').map((r) => r.line))
    const losses = new Set(result.records.filter((r) => r.entry === 'U-439').map((r) => r.line))
    const newline = source.includes('\r\n') ? '\r\n' : '\n'
    const { visits, lines } = makeContext(source)
    this.before = lines
    this.attachedLoss = false
    for (const { node } of visits) {
      if (node.type !== 'block_quote' || !node.pos || !openers.has(node.pos.startLine)) continue
      const [first, second] = node.children ?? []
      if (first?.type !== 'paragraph' || !first.pos) continue
      const end = lastLine(first.pos)
      if (losses.has(end)) this.attachedLoss = true
      if (second?.type !== 'paragraph' || second.pos?.startLine !== end + 1) continue
      this.markBoundary(lineText(lines, node.pos.startLine), end + 1, newline)
    }
    this.marked = source.split('\n').map((line, index) => {
      const blank = this.boundaries.get(index + 1)
      if (blank !== undefined) this.originalLines.push(index + 1)
      this.originalLines.push(index + 1)
      return (blank ?? '') + line
    }).join('\n')
    this.after = readLines(this.marked)
  }

  private markBoundary(opener: string, line: number, newline: string): void {
    const prefix = opener.slice(0, opener.lastIndexOf('>') + 1).replace(/^\uFEFF/u, '')
    if (prefix !== '') this.boundaries.set(line, prefix + newline)
  }

  originalRecord(record: ReportRecord): ReportRecord {
    const moved = { ...record, line: this.originalLines[record.line] ?? record.line }
    if (!record.range) return moved
    return { ...moved, range: { startOffset: this.offset(record.range.startOffset),
      endOffset: this.offset(record.range.endOffset) } }
  }

  private offset(at: number): number {
    const line = lineOf(this.after, at)
    return lineStart(this.before, this.originalLines[line] ?? line) + at - lineStart(this.after, line)
  }
}
