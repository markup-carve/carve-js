import type { Event, Token } from 'micromark-util-types'

function schemeStart(source: string, events: readonly Event[], at: number): number | undefined {
  const data = events[at]!
  const wrapper = events[at + 2]!
  const email = events[at + 3]!
  if (data[0] !== 'enter' || data[1].type !== 'data' || events[at + 1]?.[1] !== data[1]
    || wrapper[0] !== 'enter' || wrapper[1].type !== 'literalAutolink'
    || email[0] !== 'enter' || email[1].type !== 'literalAutolinkEmail') return undefined
  const end = data[1].end.offset
  const start = end - 7
  if (start < data[1].start.offset || source.slice(start, end) !== 'mailto:') return undefined
  const preceding = source[start - 1]
  return preceding !== undefined && /[A-Za-z0-9_+.-]/u.test(preceding) ? undefined : start
}

interface Replacement { token: Token, context?: Event[2] }

function replaceScheme(events: readonly Event[], at: number, start: number,
  replacements: Map<Token, Replacement>): void {
  const dataEvent = events[at]!
  const data = dataEvent[1]
  const wrapper = events[at + 2]![1]
  const emailEvent = events[at + 3]!
  const email = emailEvent[1]
  const shortData: Token = { ...data, end: { ...data.end, _bufferIndex: (data.end._bufferIndex ?? 0) - 7,
    column: data.end.column - 7, offset: start } }
  const startPoint = { ...email.start, _bufferIndex: (email.start._bufferIndex ?? 0) - 7,
    column: email.start.column - 7, offset: start }
  const expandedEmail = { ...email, start: startPoint }
  const original = emailEvent[2]
  const context = { ...original, sliceSerialize: (token: Token) => token === expandedEmail
    ? `mailto:${original.sliceSerialize(email)}` : original.sliceSerialize(token) }
  const dataContext = dataEvent[2]
  const shortened = dataContext.sliceSerialize(data).slice(0, -7)
  replacements.set(data, { token: shortData, context: { ...dataContext,
    sliceSerialize: (token: Token) => token === shortData ? shortened : dataContext.sliceSerialize(token) } })
  replacements.set(wrapper, { token: { ...wrapper, start: startPoint } })
  replacements.set(email, { token: expandedEmail, context })
}

/** Keep an authored mailto scheme with the email literal that follows it. */
export function gfmMailtoSchemes(source: string, events: Event[]): Event[] {
  if (!source.includes('mailto:')) return events
  const replacements = new Map<Token, Replacement>()
  for (let at = 0; at + 5 < events.length; at++) {
    const start = schemeStart(source, events, at)
    if (start !== undefined) replaceScheme(events, at, start, replacements)
  }
  return replacements.size === 0 ? events : events.map(([kind, token, context]) => {
    const replacement = replacements.get(token)
    return [kind, replacement?.token ?? token, replacement?.context ?? context]
  })
}
