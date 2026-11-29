import type { CompileContext, Event, HtmlExtension, Token } from 'micromark-util-types'

interface EmailReplacement { key: string, marker: string, html: string }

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

function emailReplacement(input: string, at: number, serial: number): EmailReplacement | undefined {
  const start = input.lastIndexOf('<', at)
  const end = input.indexOf('>', at + 2)
  if (start < 0 || end < 0) return undefined
  const candidate = input.slice(start, end + 1)
  if (!/^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]*\\\+[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+>$/u
    .test(candidate)) return undefined
  let key = `carveescapedemail${serial}x`
  while (input.includes(key)) key += 'x'
  const address = candidate.slice(1, -1).replace('\\+', '+')
  return { key, marker: escapeHtml(candidate.replace('\\+', key)),
    html: `&lt;<a href="mailto:${escapeHtml(address)}">${escapeHtml(address)}</a>&gt;` }
}

/** Mark the escaped plus in the compiler and restore its 0.1 email link after HTML compilation. */
export function escapedGfmEmails(input: string, events: readonly Event[]): {
  extension: HtmlExtension | undefined, restore: (html: string) => string
} {
  if (!input.includes('\\+') || !input.includes('<')) return { extension: undefined, restore: html => html }
  const denied = input.includes('[') ? nestedEmailEscapes(events) : new Set<number>()
  const byKey = new Map<string, EmailReplacement>()
  const extension: HtmlExtension = { exit: { characterEscapeValue(this: CompileContext, token: Token) {
    const value = this.sliceSerialize(token)
    const replacement = value === '+' && !denied.has(token.start.offset)
      ? emailReplacement(input, token.start.offset - 1, byKey.size) : undefined
    if (replacement !== undefined) byKey.set(replacement.key, replacement)
    this.raw(replacement?.key ?? this.encode(value))
  } } }
  return { extension, restore: html => html.replace(/&lt;[^<>\n]*?carveescapedemail\d+x+[^<>\n]*?&gt;/gu, text => {
    const key = /carveescapedemail\d+x+/u.exec(text)?.[0]
    const replacement = key === undefined ? undefined : byKey.get(key)
    return replacement !== undefined && replacement.marker === text ? replacement.html : text
  }) }
}
