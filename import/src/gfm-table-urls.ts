import type { CompileContext, Handle, HtmlExtension, Token } from 'micromark-util-types'

function encodeBareBrackets(value: string): string {
  return value.replace(/(\\*)([\[\]])/gu, (_whole, slashes: string, bracket: string) =>
    slashes.length % 2 === 1 ? `${slashes}${bracket}` : `${slashes}${bracket === '[' ? '%5B' : '%5D'}`)
}

/** The table row consumes one slash before a pipe at every run length. */
function tableUrl(this: CompileContext, token: Token, original: ((token: Token) => string | undefined) | undefined,
  prefix = ''): void {
  const raw = this.getData('tableAlign') ? original?.(token) ?? this.sliceSerialize(token) : this.sliceSerialize(token)
  const table = this.getData('tableAlign')
  const value = table ? raw.replace(/(\\+)\|/gu, (_whole, slashes: string) => `${'\\'.repeat(slashes.length - 1)}|`) : raw
  const href = encodeBareBrackets(table ? (prefix + value).replaceAll('|', '%7C') : (prefix + value))
    .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  this.tag(`<a href="${href}">`)
  this.raw(this.encode(value))
  this.tag('</a>')
}

/** URL token handlers for bare and angle autolinks; the rest of GFM's table HTML stays upstream. */
export function gfmTableUrls(original?: (token: Token) => string | undefined): HtmlExtension {
  const http: Handle = function (token) { tableUrl.call(this, token, original) }
  const www: Handle = function (token) { tableUrl.call(this, token, original, 'http://') }
  const email: Handle = function (token) { tableUrl.call(this, token, original, 'mailto:') }
  return { exit: { literalAutolinkHttp: http, literalAutolinkWww: www, literalAutolinkEmail: email,
    autolinkProtocol: http, autolinkEmail: email } }
}
