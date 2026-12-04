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

/** The data tokens right after the link, and whether the text runs on into other inline syntax after them. */
function followingData(events: readonly Event[], index: number): { data: Token[], open: boolean } {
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
  const next = events[at]
  return { data, open: next !== undefined && next[0] === 'enter' && next[1].type !== 'lineEnding' }
}

interface Extended { links: Map<Token, string>, cuts: Map<Token, number> }

function extend(events: readonly Event[], index: number, found: Extended): void {
  const [, token, context] = events[index]!
  const { data, open } = followingData(events, index)
  if (data.length === 0) return
  const own = context.sliceSerialize(token)
  const full = own + data.map(each => context.sliceSerialize(each)).join('')
  const stop = /[\t\n\v\f\r <]/u.exec(full.slice(own.length))
  // cmark-gfm's URL would run on through the inline syntax that follows; micromark's end is kept there.
  if (stop === null && open) return
  const end = trimmedEnd(full, stop === null ? full.length : own.length + stop.index)
  // Micromark also stops at an escape inside the URL, while cmark-gfm keeps the authored run.
  if (end <= own.length || !/[^\P{White_Space}\t\n\v\f\r ]/u.test(full.slice(own.length, end))
    && !own.endsWith('\\')) return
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
