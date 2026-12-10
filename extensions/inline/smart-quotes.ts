import type { ExtensionBundle } from '../../src/extensions/standard/bundle.ts'
import type { CatalogExtensionDefinition } from '../../src/extensions/types.ts'
import { SMART_QUOTE_LOCALES, isSmartQuoteLocaleSupported as localeSupported,
  quoteGlyphsForLocale } from '../../src/typography-locales.ts'

export { SMART_QUOTE_LOCALES }
export type { QuoteCharacters } from '../../src/typography-locales.ts'

export interface SmartQuotesOptions {
  /** Exact locale, then its language; an unknown locale uses English. */
  locale?: string
  openDoubleQuote?: string
  closeDoubleQuote?: string
  openSingleQuote?: string
  closeSingleQuote?: string
}

export function smartQuoteLocales(): string[] {
  return Object.keys(SMART_QUOTE_LOCALES)
}

export function isSmartQuoteLocaleSupported(locale: string): boolean {
  return localeSupported(locale)
}

/** Locale quote glyphs for smart typography; the `smartTypography` option still turns it on. */
export function smartQuotes(options: SmartQuotesOptions = {}): ExtensionBundle {
  const quotes = quoteGlyphsForLocale(options.locale ?? 'en')
  const extension: CatalogExtensionDefinition = { name: 'carve.smartQuotes', version: '1', props: {}, slots: {}, quotes: [
    options.openDoubleQuote ?? quotes[0], options.closeDoubleQuote ?? quotes[1],
    options.openSingleQuote ?? quotes[2], options.closeSingleQuote ?? quotes[3],
  ], ...(options.closeSingleQuote === undefined ? {} : { apostrophe: options.closeSingleQuote }) }
  return { extensions: [extension], renderers: {} }
}
