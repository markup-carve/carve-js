import { smartQuotes } from '../extensions/inline/smart-quotes.ts'
import { cloneTree, forEachSlot, type DocumentNode, type Node } from './ast.ts'
import { CarveOptionError } from './options.ts'
import { validateTree } from './ast-validate.ts'
import { codePointBefore, isAsciiDigit, isBoundarySpace, isWordCharacter, NO_CHARACTER } from './unicode.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { CHARACTER_CLASSES, CLASS_QUOTE_OPENS_AFTER } from './inline-tables.ts'

export interface TreeTypographyOptions {
  locale?: string
  extensions?: readonly ExtensionDefinition[]
}

type Quotes = readonly [string, string, string, string]

function quoteGlyphs(locale: string): Quotes {
  const bundle = smartQuotes({ locale })
  return bundle.extensions[0]!.quotes as Quotes
}

function quoteOpens(previous: string, quotes: Quotes): boolean {
  const code = previous.codePointAt(0) ?? NO_CHARACTER
  return isBoundarySpace(code) || (code >= 0 && code < 128 && (CHARACTER_CLASSES[code]! & CLASS_QUOTE_OPENS_AFTER) !== 0) ||
    previous === '“' || previous === '‘' || previous === quotes[0].at(-1) || previous === quotes[2].at(-1)
}

function dashGlyphs(length: number): string {
  if (length % 3 === 0) return '—'.repeat(length / 3)
  if (length % 2 === 0) return '–'.repeat(length / 2)
  return '—' + dashGlyphs(length - 3)
}

function quoteGlyph(mark: string, previous: string, next: string, quotes: Quotes): string {
  const before = previous.codePointAt(0) ?? NO_CHARACTER
  const after = next.codePointAt(0) ?? NO_CHARACTER
  if (mark === "'" && (isAsciiDigit(after) || (isWordCharacter(before) && isWordCharacter(after)))) return '’'
  return mark === '"' ? quotes[quoteOpens(previous, quotes) ? 0 : 1]! : quotes[quoteOpens(previous, quotes) ? 2 : 3]!
}

const TOKENS = /https?:\/\/[^\s"'<>]+|www\.[^\s"'<>]+|["']|-{2,}|\.{3}/gu

function replacement(token: string, previous: string, next: string, quotes: Quotes): string {
  if (token === '"' || token === "'") return quoteGlyph(token, previous, next, quotes)
  if (token[0] === '-') return dashGlyphs(token.length)
  if (token === '...') return '…'
  if ((token.startsWith('http://') || token.startsWith('https://') || token.startsWith('www.')) && !/[?#]/u.test(token)) {
    return token.replace(/\.{3}$/u, '…')
  }
  return token
}

function prosePunctuation(value: string, quotes: Quotes): string {
  let output = ''
  let previous = ''
  let end = 0
  for (const match of value.matchAll(TOKENS)) {
    const start = match.index
    const between = value.slice(end, start)
    output += between
    if (between.length > 0) previous = String.fromCodePoint(codePointBefore(between, between.length))
    const token = match[0]
    end = start + token.length
    const next = end < value.length ? String.fromCodePoint(value.codePointAt(end)!) : ''
    const glyph = replacement(token, previous, next, quotes)
    output += glyph
    previous = String.fromCodePoint(codePointBefore(glyph, glyph.length))
  }
  return output + value.slice(end)
}

function transformNode(node: Node, quotes: Quotes, declarations: DocumentNode['extensions']): void {
  if (node.type === 'text') {
    node.value = prosePunctuation(node.value, quotes)
    return
  }
  forEachSlot(node, (children) => {
    for (const child of children) transformNode(child, quotes, declarations)
  }, undefined, declarations ?? [])
}

/** C2-T-061: returns literal punctuation in a fresh tree without changing the caller's document. */
export function smartTypographyTree(document: DocumentNode, options: TreeTypographyOptions = {}): DocumentNode {
  if (options === null || typeof options !== 'object' || Array.isArray(options) ||
    Object.keys(options).some((key) => key !== 'locale' && key !== 'extensions') ||
    (options.locale !== undefined && typeof options.locale !== 'string')) {
    throw new CarveOptionError('locale', 'expected a string')
  }
  validateTree(document, undefined, undefined, options.extensions ?? [])
  const copy = cloneTree(document)
  transformNode(copy, quoteGlyphs(options.locale ?? 'en'), copy.extensions)
  return copy
}
