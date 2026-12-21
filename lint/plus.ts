// The plus rules of C2-W-162 and C2-W-163, which read the plus forms the block pass found.
import { type PlusRecord } from '../src/state.ts'
import { plusForms, plusFormStart } from '../src/plus-free.ts'
import { type RuleId } from './catalog.ts'
import { active } from './active.ts'
import { type LintContext } from './types.ts'

const MARK = String.raw`(?:[-*]|\.|[0-9]{1,9}[.)]|[A-Za-z][.)]|[IVXLCDMivxlcdm]{2,9}[.)])`
// A line whose text behind quote marks, indentation or list markers is `+` alone (C2-W-163).
const PLUS_SPELLING = new RegExp(String.raw`^([ \t>]*|[ \t]*(?:>[ \t]*|${MARK}[ \t]+)*${MARK}(?:[ \t]+\[[ xX]\])?[ \t]+)\+[ \t]*$`)
const MARKER_PREFIX = new RegExp(String.raw`(?:^|[ \t>])${MARK}(?:[ \t]+\[[ xX]\])?[ \t]+$`)

const ATTACH_MESSAGE = 0
const MESSAGE_STANDALONE_OUTSIDE = 0
const MESSAGE_STANDALONE_IN_ITEM = 1
const MESSAGE_MARKER_LINE = 2

function inListItem(context: LintContext, path: string): boolean {
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
    if (context.nodeTypes.get(path.slice(0, at)) === 'list_item') return true
  }
  return context.nodeTypes.get(path) === 'list_item'
}

/** C2-W-163: a 0.1 plus continuation that 0.2 reads as text. An effective plus form gets only `plus-attach`. */
function continuationMarkers(context: LintContext, effective: ReadonlySet<number>): void {
  const source = context.source
  for (const line of context.lines) {
    if (line.opaque) continue
    const prefix = PLUS_SPELLING.exec(source.slice(line.start, line.end))?.[1]
    if (prefix === undefined) continue
    const plus = line.start + prefix.length
    if (effective.has(plus)) continue
    let index = MESSAGE_STANDALONE_OUTSIDE
    if (MARKER_PREFIX.test(prefix)) index = MESSAGE_MARKER_LINE
    else if (inListItem(context, line.path)) index = MESSAGE_STANDALONE_IN_ITEM
    context.report('deprecated-continuation-marker', plus, plus + 1, line.path, {}, index)
  }
}

function report(context: LintContext, id: RuleId, record: PlusRecord, index: number): void {
  context.report(id, record.plus, record.plus + 1, '', {}, index)
}

/** C2-W-162: the range of `plus-attach` is its fix range, from the plus line or marker line to the end of the region. */
function reportAttach(context: LintContext, record: PlusRecord): void {
  context.report('plus-attach', plusFormStart(context.source, record), record.regionEnd, '', {}, ATTACH_MESSAGE)
}

/** C2-W-162, C2-W-163: each effective plus form, and each refused one in or directly after a list item or quote. */
export function lintPlus(context: LintContext): void {
  const options = context.options
  const attach = active('plus-attach', options)
  const refused = active('plus-refused', options)
  const continuation = active('deprecated-continuation-marker', options)
  if (!attach && !refused && !continuation) return
  const records = plusForms(context.source, context.frontmatterOpens)
  const effective = new Set<number>()
  for (const record of records) {
    if (record.regionEnd >= 0) effective.add(record.plus)
    if (record.regionEnd >= 0 && attach) reportAttach(context, record)
    else if (record.regionEnd < 0 && refused) report(context, 'plus-refused', record, record.reason)
  }
  if (continuation) continuationMarkers(context, effective)
}
