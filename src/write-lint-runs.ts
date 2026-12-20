// C2-W-146 can expose the next tag or a preceding unclosed delimiter after a single escape.
// Collect independent requests together so long runs need no extra readback budget.
import type { ModelInline, ModelLine } from '../lint/data-model.ts'
import { DATA_RULES, useRecords } from '../lint/data-tables.ts'
import type { LintContext } from '../lint/types.ts'

const EMPHASIS = DATA_RULES.find(rule => rule.id === 'unclosed-inline-emphasis')

export class WriterFindings {
  readonly starts = new Set<number>()
  private readonly tags = new Map<number, number>()
  private readonly emphasis = new Set<number>()

  readonly report: LintContext['report'] = (id, start, end, _path, _values, message) => {
    // Case two points to a formed closer, not a text marker.
    if (id === 'emphasis-marker-before-attributes' && message !== 0) return
    this.starts.add(start)
    if (id === 'bare-html-tag') this.tags.set(start, end)
    if (id === 'unclosed-inline-emphasis') this.emphasis.add(start)
  }

  expand(lines: readonly ModelLine[], inline: readonly ModelInline[], context: LintContext): void {
    for (const [start, end] of this.tags) {
      const line = lines[(context.offsetLines[start] ?? 0) - 1]
      if (line !== undefined) remainingTags(line, end, context, this.starts)
    }
    if (this.emphasis.size === 0 || inline.length < 2) return
    const candidates = runOpeners(lines, inline, context)
    const exposed = new Set<string>()
    for (let index = lines.length - 1; index >= 0; index--) {
      const line = lines[index]!
      if (line.leaf_start !== lines[index + 1]?.leaf_start) exposed.clear()
      this.earlierOnLine(line, exposed, candidates)
    }
  }

  private earlierOnLine(line: ModelLine, exposed: Set<string>, candidates: ReadonlySet<number>): void {
    for (let i = line.text.length - 1; i >= 0; i--) {
      const mark = line.text[i]!
      if (mark !== '*' && mark !== '/') continue
      const at = line.start + i
      if (this.emphasis.has(at)) exposed.add(mark)
      else if (exposed.has(mark) && candidates.has(at)) this.starts.add(at)
      else exposed.delete(mark)
    }
  }
}

// The rule checks both the raw tail of its own text run and the masked lines beyond it.
// Ask it for run-local openers with the latter hidden. Only a chain ending at a real
// finding can be exposed. A noncandidate mark blocks all earlier ones of that kind.
function runOpeners(lines: readonly ModelLine[], inline: readonly ModelInline[], context: LintContext): Set<number> {
  const starts = new Set<number>()
  if (EMPHASIS?.over !== 'inline') return starts
  const collect: LintContext = { ...context, report(_id, start) { starts.add(start) } }
  // Give each line its own lookup key to avoid scanning the rest of the paragraph for every run.
  useRecords([], [], undefined, () => lines.map(({ start, body_start, raw_body }) =>
    ({ start, leaf_start: start, body_start, raw_body, text: '' })))
  try {
    for (const record of inline) if (record.type === 'text_run') EMPHASIS.run(record, record.path, collect)
  } finally {
    useRecords([], [])
  }
  return starts
}

// A tag contains no second opening angle. Escaping it exposes exactly the first tag
// of the remaining masked text. Batch those independent starts into one writer readback.
const TAG_RULE = DATA_RULES.find(rule => rule.id === 'bare-html-tag')

function remainingTags(line: ModelLine, end: number, context: LintContext, starts: Set<number>): void {
  if (TAG_RULE?.over !== 'line' || !line.text.includes('<', end - line.start)) return
  let next = end
  const suffix = { ...line }
  const collect: LintContext = { ...context, report(_id, start, stop) {
    starts.add(start)
    next = stop
  } }
  do {
    suffix.start = next
    suffix.text = line.text.slice(next - line.start)
    TAG_RULE.run(suffix, '', collect)
  } while (next > suffix.start && next < line.end)
}
