import type { Event } from 'micromark-util-types'
import { applyEdits, isEscaped, type Edit } from './gfm-table-labels.ts'
import { within } from './gfm-table-links.ts'

const OPAQUE = new Set(['codeText', 'codeFenced', 'codeIndented', 'htmlFlow', 'htmlText', 'autolink'])

/** An invalid second label must not consume the shortcut reference before it. */
export function gfmShortcutFollowers(input: string, events: readonly Event[]):
  { input: string, originalOffset: (at: number) => number } {
  if (!input.includes('][[')) return { input, originalOffset: at => at }
  const opaque = within(events.filter(([kind, token]) => kind === 'exit' && OPAQUE.has(token.type))
    .map(([, token]): [number, number] => [token.start.offset, token.end.offset]))
  const edits: Edit[] = []
  for (let at = input.indexOf('][['); at >= 0; at = input.indexOf('][[', at + 3)) {
    const open = input.lastIndexOf('[', at)
    if (open < 0 || opaque(open) || opaque(at) || isEscaped(input, open)
      || isEscaped(input, at) || isEscaped(input, at + 1)) continue
    const label = input.slice(open + 1, at)
    if (label === '' || /[\[\]\r\n]/u.test(label)) continue
    edits.push({ start: at + 1, end: at + 1, text: '\\' })
  }
  return applyEdits(input, edits)
}
