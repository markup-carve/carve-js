export type QuoteCharacters = readonly [string, string, string, string]

export const SMART_QUOTE_LOCALES: Readonly<Record<string, QuoteCharacters>> = Object.freeze({
  en: ['“', '”', '‘', '’'],
  de: ['„', '“', '‚', '‘'],
  'de-CH': ['«', '»', '‹', '›'],
  fr: ['« ', ' »', '‹ ', ' ›'],
  pl: ['„', '”', '‚', '’'],
  ru: ['«', '»', '„', '“'],
  ja: ['「', '」', '『', '』'],
  zh: ['「', '」', '『', '』'],
  sv: ['”', '”', '’', '’'],
  da: ['„', '“', '‚', '‘'],
  fi: ['”', '”', '’', '’'],
  cs: ['„', '“', '‚', '‘'],
  hu: ['„', '”', '‚', '’'],
  it: ['«', '»', '“', '”'],
  es: ['«', '»', '“', '”'],
  pt: ['«', '»', '“', '”'],
  nl: ['“', '”', '‘', '’'],
  nb: ['«', '»', '‘', '’'],
  nn: ['«', '»', '‘', '’'],
  uk: ['«', '»', '„', '“'],
})

/** C2-X-075: match the exact locale, then its language, ignoring case and reading `_` as `-`. */
function localeKeys(locale: string): [string, string] {
  const normalized = locale.replaceAll('_', '-').replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
  const exact = Object.keys(SMART_QUOTE_LOCALES).find((key) => key.toLowerCase() === normalized) ?? normalized
  return [exact, normalized.split('-')[0] ?? normalized]
}

export function isSmartQuoteLocaleSupported(locale: string): boolean {
  return localeKeys(locale).some((key) => Object.hasOwn(SMART_QUOTE_LOCALES, key))
}

export function quoteGlyphsForLocale(locale: string): QuoteCharacters {
  const [exact, language] = localeKeys(locale)
  const own = (key: string) => Object.hasOwn(SMART_QUOTE_LOCALES, key) ? SMART_QUOTE_LOCALES[key] : undefined
  return own(exact) ?? own(language) ?? SMART_QUOTE_LOCALES['en']!
}
