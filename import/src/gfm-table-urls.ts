import type { CompileContext, Handle, HtmlExtension, Token } from 'micromark-util-types'
import { decodeReferences } from './character-references.ts'

function encodeBareBrackets(value: string): string {
  return value.replace(/(\\*)([\[\]])/gu, (_whole, slashes: string, bracket: string) =>
    slashes.length % 2 === 1 ? `${slashes}${bracket}` : `${slashes}${bracket === '[' ? '%5B' : '%5D'}`)
}

/** The table row consumes one slash before a pipe at every run length. */
export function tableUrl(this: CompileContext, token: Token, original: ((token: Token) => string | undefined) | undefined,
  prefix = '', source?: string): void {
  const table = this.getData('tableAlign')
  // `original` counts the URLs of a row, so it runs even where `source` already holds the URL.
  const recorded = table ? original?.(token) : undefined
  const raw = source ?? recorded ?? this.sliceSerialize(token)
  const cell = table ? raw.replace(/(\\+)\|/gu, (_whole, slashes: string) => `${'\\'.repeat(slashes.length - 1)}|`) : raw
  // cmark decodes the character references of an angle autolink; a literal one has none of its own.
  const angle = token.type === 'autolinkProtocol' || token.type === 'autolinkEmail'
  const value = angle ? decodeReferences(cell) : cell
  const url = table ? (prefix + value).replaceAll('|', '%7C') : prefix + value
  // 0.1 encoded a non-ASCII space (carve-js#5844); a decoded ASCII one would end the destination.
  const href = (angle ? url : encodeBareBrackets(url))
    .replace(/[\x00-\x1f\x7f-\x9f\p{White_Space}]/gu, encodeURIComponent)
    .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  this.tag(`<a href="${href}">`)
  this.raw(this.encode(value))
  this.tag('</a>')
}

/** URL token handlers for bare and angle autolinks; the rest of GFM's table HTML stays upstream. */
export function gfmTableUrls(original?: (token: Token) => string | undefined): HtmlExtension {
  const http: Handle = function (token) { tableUrl.call(this, token, original) }
  const www: Handle = function (token) { tableUrl.call(this, token, original, 'http://') }
  const email: Handle = function (token) {
    const value = this.sliceSerialize(token)
    const withScheme = value.startsWith('mailto:')
    tableUrl.call(this, token, original, withScheme ? '' : 'mailto:', withScheme ? value : undefined)
  }
  return { exit: { literalAutolinkHttp: http, literalAutolinkWww: www, literalAutolinkEmail: email,
    autolinkProtocol: http, autolinkEmail: email } }
}
