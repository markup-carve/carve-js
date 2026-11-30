import { decodeString } from 'micromark-util-decode-string'
import type { CompileContext, HtmlExtension, Token } from 'micromark-util-types'

/** CommonMark replaces only U+0000, a surrogate and a value past U+10FFFF; micromark also replaces C0, DEL and C1. */
export function numericReference(value: string, base: number): string {
  const code = Number.parseInt(value, base)
  return code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff ? '�' : String.fromCodePoint(code)
}

const REFERENCE = /&(#(?:\d{1,7}|[xX][\da-fA-F]{1,6})|[\da-zA-Z]{1,31});/gu
const ESCAPE_OR_REFERENCE = /\\([!-/:-@[-`{-~])|&(#(?:\d{1,7}|[xX][\da-fA-F]{1,6})|[\da-zA-Z]{1,31});/gu

function reference(whole: string, body: string): string {
  if (!body.startsWith('#')) return decodeString(whole)
  const hex = body[1] === 'x' || body[1] === 'X'
  return numericReference(body.slice(hex ? 2 : 1), hex ? 16 : 10)
}

/** The character references of a span that reads no backslash escapes, such as an angle autolink. */
export function decodeReferences(value: string): string {
  return value.includes('&') ? value.replace(REFERENCE, reference) : value
}

/** The href of an angle autolink: references decoded, no escapes, no URI normalization; a bare address gets `mailto:`. */
export function angleAutolinkHref(raw: string): string {
  const value = decodeReferences(raw)
  return value.includes('@') && !value.includes(':') ? `mailto:${value}` : value
}

/** `decodeString` with CommonMark's numeric references. */
export function decodeCommonmark(value: string): string {
  return value.replace(ESCAPE_OR_REFERENCE, (whole, escape: string | undefined, body: string | undefined) =>
    escape ?? reference(whole, body!))
}

export function commonmarkReferences(): HtmlExtension {
  return { exit: { characterReferenceValue(this: CompileContext, token: Token) {
    const value = this.sliceSerialize(token)
    const type = this.getData('characterReferenceType')
    const decoded = type === undefined ? decodeString(`&${value};`)
      : numericReference(value, type === 'characterReferenceMarkerNumeric' ? 10 : 16)
    this.raw(this.encode(decoded))
    this.setData('characterReferenceType')
  } } }
}
