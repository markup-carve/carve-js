import type { Event } from 'micromark-util-types'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'
import { applyEdits, isEscaped, type Edit } from './gfm-table-labels.ts'
import { within } from './gfm-table-links.ts'

const OPAQUE = new Set(['codeText', 'codeFenced', 'codeIndented', 'htmlFlow', 'htmlText', 'autolink',
  'resourceDestinationString', 'yaml', 'toml', 'mathFlow', 'mathText'])

interface Guards {
  opaque: (at: number) => boolean
  insideLink: (at: number) => boolean
  inlineLinks: ReadonlySet<number>
  definitions: ReadonlySet<string>
}

function shortcutCandidate(input: string, open: number, at: number, guards: Guards): boolean {
  if (open < 0 || guards.opaque(open) || guards.opaque(at) || guards.insideLink(open)
    || isEscaped(input, open) || isEscaped(input, at) || isEscaped(input, at + 1)
    || guards.inlineLinks.has(at + 1)) return false
  const label = input.slice(open + 1, at)
  return label !== '' && !/[\[\]\r\n]/u.test(label) && guards.definitions.has(normalizeIdentifier(label))
}

/** An invalid second label must not consume the shortcut reference before it. */
export function gfmShortcutFollowers(input: string, events: readonly Event[]):
  { input: string, originalOffset: (at: number) => number, starts: Set<number> } {
  const starts = new Set<number>()
  if (!input.includes('][[')) return { input, originalOffset: at => at, starts }
  const opaque = within(events.filter(([kind, token]) => kind === 'exit'
    && (OPAQUE.has(token.type) || token.type.startsWith('literalAutolink')))
    .map(([, token]): [number, number] => [token.start.offset, token.end.offset]))
  const insideLink = within(events.filter(([kind, token]) => kind === 'exit' && token.type === 'link')
    .map(([, token]): [number, number] => [token.start.offset, token.end.offset]))
  const definitions = new Set(events.filter(([kind, token]) => kind === 'exit' && token.type === 'definitionLabelString')
    .map(([, token, context]) => normalizeIdentifier(context.sliceSerialize(token))))
  const inlineLinks = new Set(events.filter(([kind, token]) => kind === 'enter' && token.type === 'link')
    .map(([, token]) => token.start.offset))
  const guards: Guards = { opaque, insideLink, inlineLinks, definitions }
  const edits: Edit[] = []
  for (let at = input.indexOf('][['); at >= 0; at = input.indexOf('][[', at + 3)) {
    const open = input.lastIndexOf('[', at)
    if (!shortcutCandidate(input, open, at, guards)) continue
    starts.add(open)
    if (input[open - 1] === '!' && !isEscaped(input, open - 1)) starts.add(open - 1)
    edits.push({ start: at + 1, end: at + 1, text: '\\' })
  }
  return { ...applyEdits(input, edits), starts }
}
