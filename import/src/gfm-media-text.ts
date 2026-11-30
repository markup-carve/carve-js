// What micromark compiles inside media that GFM import keeps as the authored text.
// carve#7039: an autolink in link text compiles as an anchor inside the anchor, which the HTML parser splits into two
// links. GFM 6.6 lets the autolink bind tighter than the brackets; C2-I-071 keeps the outer destination and flattens
// the inner link to its text.
// carve#7052: a footnote call in image alt text compiles as a number the alt drops; the 0.1 importer and C2-I-074
// keep the authored `[^label]` as alt text.
import type { Event, Token } from 'micromark-util-types'

const AUTOLINK_VALUES: ReadonlySet<string> = new Set(['autolinkProtocol', 'autolinkEmail', 'literalAutolinkHttp',
  'literalAutolinkWww', 'literalAutolinkEmail'])

interface Depths { link: number, image: number }

function track(depths: Depths, [kind, token]: Event): void {
  if (token.type === 'link' || token.type === 'image') depths[token.type] += kind === 'enter' ? 1 : -1
}

/** The exit of the footnote call that `events[at]` enters. */
function callExit(events: readonly Event[], at: number): number {
  const call = events[at]![1]
  let end = at + 1
  while (end < events.length && !(events[end]![0] === 'exit' && events[end]![1] === call)) end++
  return end
}

/** `events` with autolinks in link text and footnote calls in alt text compiled as their text; the same list where there is none. */
export function flattenMediaText(events: Event[]): Event[] {
  const depths: Depths = { link: 0, image: 0 }
  let result: Event[] | undefined
  const replaced = new Map<Token, Token>()
  for (let at = 0; at < events.length; at++) {
    const event = events[at]!
    const [kind, token, context] = event
    track(depths, event)
    if (depths.image > 0 && kind === 'enter' && token.type === 'gfmFootnoteCall') {
      result ??= events.slice(0, at)
      const data: Token = { ...token, type: 'data' }
      result.push(['enter', data, context], ['exit', data, context])
      at = callExit(events, at)
      continue
    }
    const flattened = depths.link > 0 && AUTOLINK_VALUES.has(token.type)
    if (!flattened) { result?.push(event); continue }
    result ??= events.slice(0, at)
    let data = replaced.get(token)
    if (data === undefined) replaced.set(token, data = { ...token, type: 'data' })
    result.push([kind, data, context])
  }
  return result ?? events
}
