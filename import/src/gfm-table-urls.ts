import { sanitizeUri } from 'micromark-util-sanitize-uri'
import type { CompileContext, Handle, HtmlExtension, Token } from 'micromark-util-types'

/** The table row consumes a pipe escape before inline URL parsing, as it already does for ordinary cell text. */
function tableUrl(this: CompileContext, token: Token, prefix = ''): void {
  const raw = this.sliceSerialize(token)
  const value = this.getData('tableAlign') ? raw.replace(/\\\|/gu, '|') : raw
  this.tag(`<a href="${sanitizeUri(prefix + value)}">`)
  this.raw(this.encode(value))
  this.tag('</a>')
}

/** URL token handlers for bare and angle autolinks; the rest of GFM's table HTML stays upstream. */
export function gfmTableUrls(): HtmlExtension {
  const http: Handle = function (token) { tableUrl.call(this, token) }
  const www: Handle = function (token) { tableUrl.call(this, token, 'http://') }
  const email: Handle = function (token) { tableUrl.call(this, token, 'mailto:') }
  return { exit: { literalAutolinkHttp: http, literalAutolinkWww: www, literalAutolinkEmail: email,
    autolinkProtocol: http, autolinkEmail: email } }
}
