// What micromark compiles inside media that GFM import keeps as the authored text.
// carve#7039: an autolink in link text compiles as an anchor inside the anchor, which the HTML parser splits into two
// links. GFM 6.6 lets the autolink bind tighter than the brackets; C2-I-071 keeps the outer destination and flattens
// the inner link to its text.
import type { Event, Token } from 'micromark-util-types'

const AUTOLINK_VALUES: ReadonlySet<string> = new Set(['autolinkProtocol', 'autolinkEmail', 'literalAutolinkHttp',
  'literalAutolinkWww', 'literalAutolinkEmail'])

/** `events` with autolinks in link text compiled as their text; the same list where there is none. */
export function flattenMediaText(events: Event[]): Event[] {
  let depth = 0
  let result: Event[] | undefined
  const replaced = new Map<Token, Token>()
  for (let at = 0; at < events.length; at++) {
    const event = events[at]!
    const [kind, token, context] = event
    if (token.type === 'link') depth += kind === 'enter' ? 1 : -1
    const flattened = depth > 0 && AUTOLINK_VALUES.has(token.type)
    if (!flattened) { result?.push(event); continue }
    result ??= events.slice(0, at)
    let data = replaced.get(token)
    if (data === undefined) replaced.set(token, data = { ...token, type: 'data' })
    result.push([kind, data, context])
  }
  return result ?? events
}
