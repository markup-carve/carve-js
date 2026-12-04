import type { CompileContext, Event, HtmlExtension, Token } from 'micromark-util-types'

interface EmailLiteral { start: number, end: number }
/** The offsets where emphasis and strike markers start and end. */
interface Markers { starts: ReadonlySet<number>, ends: ReadonlySet<number> }
interface EmailReplacement { key: string, before: string, marker: string, html: string }

const ATEXT = /[A-Za-z0-9._+-]/u
const SEQUENCES: ReadonlySet<string> = new Set(['emphasisSequence', 'strongSequence', 'strikethroughSequence'])

function nestedEmailEscapes(events: readonly Event[]): Set<number> {
  const denied = new Set<number>()
  let nested = 0
  for (const [kind, token] of events) {
    if (kind === 'enter' && (token.type === 'link' || token.type === 'image' || token.type === 'definition')) nested++
    if (kind === 'enter' && token.type === 'characterEscapeValue' && nested > 0) denied.add(token.start.offset)
    if (kind === 'exit' && (token.type === 'link' || token.type === 'image' || token.type === 'definition')) nested--
  }
  return denied
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function escapedPlus(input: string, at: number): boolean {
  return input[at] === '\\' && input[at + 1] === '+'
}

function localStart(input: string, at: number, markers: Markers): number {
  let start = at
  for (;;) {
    if (markers.ends.has(start)) return start
    if (start >= 2 && escapedPlus(input, start - 2)) { start -= 2; continue }
    const char = input[start - 1]
    // An escaped `.`, `-` or `_` is text of the address, as cmark-gfm and 0.1 read it (carve-js#5887).
    if (input[start - 2] === '\\' && char !== undefined && /[._-]/u.test(char)) { start -= 2; continue }
    if (char === undefined || !ATEXT.test(char)) return start
    start--
  }
}

function localEnd(input: string, at: number): number {
  let end = at
  for (;;) {
    if (escapedPlus(input, end)) { end += 2; continue }
    const char = input[end]
    if (char === undefined || !ATEXT.test(char)) return end
    end++
  }
}

/** Micromark's email domain: labels of alphanumerics, `-` and `_`, at least one inner dot, ending in a letter. */
function domainEnd(input: string, at: number, closers: ReadonlySet<number>): number | undefined {
  let end = at
  let dot = false
  for (;;) {
    const char = closers.has(end) ? '' : input[end] ?? ''
    if (char === '.' && /[A-Za-z0-9]/u.test(input[end + 1] ?? '')) dot = true
    else if (!/[A-Za-z0-9_-]/u.test(char)) break
    end++
  }
  return dot && /[A-Za-z]/u.test(input[end - 1] ?? '') ? end : undefined
}

/** The GFM email literal around the escaped plus at `at`, with every escaped plus read as `+` (the 0.1 reading). */
function emailLiteral(input: string, at: number, markers: Markers): EmailLiteral | undefined {
  const start = localStart(input, at, markers)
  const previous = input[start - 1]
  // An emphasis marker before the address closes the text before it (carve-js#5887).
  if (previous !== undefined && !markers.ends.has(start) && ATEXT.test(previous)) return undefined
  const at2 = localEnd(input, at)
  if (input[at2] !== '@') return undefined
  const end = domainEnd(input, at2 + 1, markers.starts)
  return end === undefined ? undefined : { start, end }
}

function emailReplacement(input: string, literal: EmailLiteral, at: number, serial: number): EmailReplacement {
  let key = `carveescapedemail${serial}x`
  while (input.includes(key)) key += 'x'
  const plain = (from: number, to: number): string => escapeHtml(input.slice(from, to).replace(/\\([._+-])/gu, '$1'))
  const scheme = input.slice(literal.start - 7, literal.start) === 'mailto:'
    && !/[A-Za-z0-9_+.-]/u.test(input[literal.start - 8] ?? '') ? 'mailto:' : ''
  const before = scheme + plain(literal.start, at)
  const address = plain(literal.start, literal.end)
  return { key, before, marker: `${before}${key}${plain(at + 2, literal.end)}`,
    html: `<a href="mailto:${address}">${scheme}${address}</a>` }
}

/** The key a match starts with: an `x` after the escaped plus runs on into the match (carve-js#5920). */
function keyAt(match: string, bySerial: readonly EmailReplacement[]): EmailReplacement | undefined {
  const replacement = bySerial[Number(/\d+/u.exec(match)![0])]
  return replacement !== undefined && match.startsWith(replacement.key) ? replacement : undefined
}

function restoreEmails(html: string, bySerial: readonly EmailReplacement[]): string {
  let out = ''
  let last = 0
  for (const match of html.matchAll(/carveescapedemail\d+x+/gu)) {
    const replacement = keyAt(match[0], bySerial)
    if (replacement === undefined) continue
    const start = match.index - replacement.before.length
    if (start >= last && html.startsWith(replacement.marker, start)) {
      out += html.slice(last, start) + replacement.html
      last = start + replacement.marker.length
    } else {
      out += `${html.slice(last, match.index)}+`
      last = match.index + replacement.key.length
    }
  }
  return out + html.slice(last)
}

/** Mark the escaped plus in the compiler and restore its 0.1 email link after HTML compilation. */
export function escapedGfmEmails(input: string, events: readonly Event[]): {
  extension: HtmlExtension | undefined, restore: (html: string) => string
} {
  if (!input.includes('\\+') || !input.includes('@')) return { extension: undefined, restore: html => html }
  const denied = input.includes('[') ? nestedEmailEscapes(events) : new Set<number>()
  const sequences = events.filter(([kind, token]) => kind === 'exit' && SEQUENCES.has(token.type)).map(([, token]) => token)
  const markers = { starts: new Set(sequences.map(token => token.start.offset)), ends: new Set(sequences.map(token => token.end.offset)) }
  const bySerial: EmailReplacement[] = []
  const linked = new Set<number>()
  const extension: HtmlExtension = { exit: { characterEscapeValue(this: CompileContext, token: Token) {
    const value = this.sliceSerialize(token)
    const literal = value === '+' && !denied.has(token.start.offset)
      ? emailLiteral(input, token.start.offset - 1, markers) : undefined
    if (literal === undefined) { this.raw(this.encode(value)); return }
    // Later escaped pluses of a literal already marked are plain text inside the restored link.
    if (linked.has(literal.start)) { this.raw('+'); return }
    const replacement = emailReplacement(input, literal, token.start.offset - 1, bySerial.length)
    linked.add(literal.start)
    bySerial.push(replacement)
    this.raw(replacement.key)
  } } }
  return { extension, restore: html => bySerial.length === 0 ? html : restoreEmails(html, bySerial) }
}
