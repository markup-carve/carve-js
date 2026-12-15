// The record a hub import fills while the reference library renders: what its HTML cannot carry, kept for the
// passes after the HTML import.
import { type Event } from 'micromark-util-types'
import { type ImportDiagnostic, type ImportResult } from './kit.ts'
import { type markdownConstructs } from './hub-constructs.ts'
import { type NestedLinks } from './djot-nested-links.ts'
import { type restoreGfmAdmonitionCarriers } from './gfm-admonition-carriers.ts'
import { type restoreGfmDefinitionCarriers } from './gfm-definition-carriers.ts'
import { type RawPlaceholders } from './raw-placeholders.ts'
import { type DjotHeadingRefs } from './djot-heading-refs.ts'
import { type DjotNoteReferenceAttrs } from './djot-note-reference-attrs.ts'
import { type GfmReferences } from './gfm-references.ts'
import { type PassThroughDialect } from './md-dialect.ts'

export type HubFormat = 'markdown' | 'gfm' | 'djot'

export function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export interface Sink {
  format?: string
  value?: string
  djotSentinel?: string
  djotAltCarrier?: string
  djotHeadingRefs?: DjotHeadingRefs | undefined
  djotNoteAttrs?: DjotNoteReferenceAttrs
  raw: RawPlaceholders
  carrierAdmonitions?: ReturnType<typeof restoreGfmAdmonitionCarriers>
  carrierListAttrs?: ReturnType<typeof restoreGfmDefinitionCarriers>
  /** Set when the caller asks for construct records; the routes then fill it. */
  constructs?: ReturnType<typeof markdownConstructs>
  alertQuotes?: { topLevel: boolean, eligible: boolean }[]
  tableFootnotes?: Map<string, string>
  tableNoteKeys?: string[]
  noteLabels?: Map<string, string>
  tableUrls?: Map<number, string[]>
  tableUrlUses?: Map<number, number>
  abbreviationParagraphs?: AbbreviationParagraph[]
  /** carve#7193: the 0.1 dialect flags that read a Carve spelling as Carve. */
  passThrough?: PassThroughDialect
  /** carve#7193: whether a definition line is read; GFM reads it unless false, Markdown only when true. */
  abbreviations?: boolean
  assessments?: ImportResult['diagnostics']
  paragraphParents?: Map<ImportResult['diagnostics'][number], ImportResult['diagnostics'][number]>
  gfmEvents?: readonly Event[]
  gfmSource?: string
  references?: GfmReferences
  semanticTags?: Set<number>
  /**
   * carve-js#5833: the footnote definition attributes djot.js drops; carve#7402: the block attribute groups with no
   * following block in their container. Both located in the input.
   */
  attributeLosses?: ImportDiagnostic[]
  losses?: ImportDiagnostic[]
  djotNotePositions?: { key: string, before: number, at: number }[]
  djotBreakMark?: string | undefined
  djotNestedLinks?: NestedLinks
  /** The Djot render holds authored markup that the HTML importer could take for note markup. */
  djotNoteLikeMarkup?: boolean
}

/** Keep the line breaks between GFM inline nodes while recognizing whole definition lines. */
export interface AbbreviationLine { parts: unknown[], separator?: unknown }
export interface AbbreviationEvidence { value: string, raw: string, authored: boolean, start: number, end: number }
export interface AbbreviationParagraph { lines: (AbbreviationEvidence | undefined)[] }

export type HubConstruct = NonNullable<Sink['constructs']>[number]
