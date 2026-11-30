import type { CompileContext, Event, HtmlExtension, Token } from 'micromark-util-types'

interface EmailLiteral { start: number, end: number }
interface EmailReplacement { key: string, before: string, marker: string, html: string }

const ATEXT = /[A-Za-z0-9._+-]/u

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

function localStart(input: string, at: number): number {
  let start = at
  for (;;) {
    if (start >= 2 && escapedPlus(input, start - 2)) { start -= 2; continue }
    const char = input[start - 1]
    // An escaped `.`, `-` or `_` still precedes the literal, so micromark refuses it.
    if (char === undefined || !ATEXT.test(char) || (input[start - 2] === '\\' && /[._-]/u.test(char))) return start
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
function domainEnd(input: string, at: number): number | undefined {
  let end = at
  let dot = false
  for (;;) {
    const char = input[end] ?? ''
    if (char === '.' && /[A-Za-z0-9]/u.test(input[end + 1] ?? '')) dot = true
    else if (!/[A-Za-z0-9_-]/u.test(char)) break
    end++
  }
  return dot && /[A-Za-z]/u.test(input[end - 1] ?? '') ? end : undefined
}

/** The GFM email literal around the escaped plus at `at`, with every escaped plus read as `+` (the 0.1 reading). */
function emailLiteral(input: string, at: number): EmailLiteral | undefined {
  const start = localStart(input, at)
  const previous = input[start - 1]
  if (previous !== undefined && (previous === '/' || ATEXT.test(previous))) return undefined
  const at2 = localEnd(input, at)
  if (input[at2] !== '@') return undefined
  const end = domainEnd(input, at2 + 1)
  return end === undefined ? undefined : { start, end }
}

function emailReplacement(input: string, literal: EmailLiteral, at: number, serial: number): EmailReplacement {
  let key = `carveescapedemail${serial}x`
  while (input.includes(key)) key += 'x'
  const plain = (from: number, to: number): string => escapeHtml(input.slice(from, to).replaceAll('\\+', '+'))
  const before = plain(literal.start, at)
  const address = plain(literal.start, literal.end)
  return { key, before, marker: `${before}${key}${plain(at + 2, literal.end)}`,
    html: `<a href="mailto:${address}">${address}</a>` }
}

function restoreEmails(html: string, byKey: ReadonlyMap<string, EmailReplacement>): string {
  let out = ''
  let last = 0
  for (const match of html.matchAll(/carveescapedemail\d+x+/gu)) {
    const replacement = byKey.get(match[0])
    if (replacement === undefined) continue
    const start = match.index - replacement.before.length
    if (start >= last && html.startsWith(replacement.marker, start)) {
      out += html.slice(last, start) + replacement.html
      last = start + replacement.marker.length
    } else {
      out += `${html.slice(last, match.index)}+`
      last = match.index + match[0].length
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
  const byKey = new Map<string, EmailReplacement>()
  const linked = new Set<number>()
  const extension: HtmlExtension = { exit: { characterEscapeValue(this: CompileContext, token: Token) {
    const value = this.sliceSerialize(token)
    const literal = value === '+' && !denied.has(token.start.offset)
      ? emailLiteral(input, token.start.offset - 1) : undefined
    if (literal === undefined) { this.raw(this.encode(value)); return }
    // Later escaped pluses of a literal already marked are plain text inside the restored link.
    if (linked.has(literal.start)) { this.raw('+'); return }
    const replacement = emailReplacement(input, literal, token.start.offset - 1, byKey.size)
    linked.add(literal.start)
    byKey.set(replacement.key, replacement)
    this.raw(replacement.key)
  } } }
  return { extension, restore: html => byKey.size === 0 ? html : restoreEmails(html, byKey) }
}
