import type { CompileContext, Event, Handle, HtmlExtension, Token } from 'micromark-util-types'
import { tableUrl } from './gfm-table-urls.ts'

const URLS = new Set(['literalAutolinkHttp', 'literalAutolinkWww'])
const TRAILING = new Set(['?', '!', '.', ',', ':', '*', '_', '~', '\'', '"'])

function count(value: string, char: string): number {
  let total = 0
  for (const each of value) if (each === char) total++
  return total
}

/** cmark-gfm's `autolink_delim`: trailing punctuation, an unbalanced `)` and a trailing entity are not the link's. */
function trimmedEnd(value: string, end: number): number {
  while (end > 0) {
    const last = value[end - 1]!
    if (TRAILING.has(last)) end--
    else if (last === ')' && count(value.slice(0, end), ')') > count(value.slice(0, end), '(')) end--
    else if (last === ';') {
      const entity = /&[a-zA-Z0-9]+;$/u.exec(value.slice(0, end))
      end = entity === null ? end - 1 : entity.index
    } else break
  }
  return end
}

/** The data tokens right after the link, as long as they are contiguous text. */
function followingData(events: readonly Event[], index: number): Token[] {
  const data: Token[] = []
  let at = index + 1
  while (events[at]?.[0] === 'exit' && events[at]![1].type === 'literalAutolink') at++
  let offset = events[index]![1].end.offset
  for (; events[at]?.[0] === 'enter' && events[at]![1].type === 'data'; at += 2) {
    const token = events[at]![1]
    if (token.start.offset !== offset) break
    data.push(token)
    offset = token.end.offset
  }
  return data
}

interface Extended { links: Map<Token, string>, cuts: Map<Token, number> }

function extend(events: readonly Event[], index: number, found: Extended): void {
  const [, token, context] = events[index]!
  const data = followingData(events, index)
  if (data.length === 0) return
  const own = context.sliceSerialize(token)
  const full = own + data.map(each => context.sliceSerialize(each)).join('')
  const stop = /[\t\n\v\f\r <]/u.exec(full.slice(own.length))
  const end = trimmedEnd(full, stop === null ? full.length : own.length + stop.index)
  // Only a non-ASCII space separates micromark's end from cmark-gfm's; ASCII text the two read alike.
  if (end <= own.length || !/[^\P{White_Space}\t\n\v\f\r ]/u.test(full.slice(own.length, end))) return
  found.links.set(token, full.slice(0, end))
  const cut = token.start.offset + end
  for (const each of data) if (each.start.offset < cut) found.cuts.set(each, cut)
}

/** cmark-gfm ends a bare URL at ASCII whitespace or `<`; micromark also ends it at a Unicode space (carve-js#5844). */
export function gfmLiteralUrlSpaces(events: readonly Event[], original: (token: Token) => string | undefined):
  HtmlExtension | undefined {
  const found: Extended = { links: new Map(), cuts: new Map() }
  events.forEach(([kind, token], index) => {
    if (kind === 'exit' && URLS.has(token.type)) extend(events, index, found)
  })
  if (found.links.size === 0) return undefined
  const link = (prefix: string): Handle => function (this: CompileContext, token: Token): undefined {
    tableUrl.call(this, token, original, prefix, found.links.get(token))
  }
  return { exit: {
    literalAutolinkHttp: link(''),
    literalAutolinkWww: link('http://'),
    data(this: CompileContext, token: Token): undefined {
      const value = this.sliceSerialize(token)
      const cut = found.cuts.get(token)
      this.raw(this.encode(cut === undefined ? value : value.slice(Math.max(0, cut - token.start.offset))))
    },
  } }
}
