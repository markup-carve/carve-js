import type { Event, Token } from 'micromark-util-types'
import { decodeString } from 'micromark-util-decode-string'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'
import { normalizeUri, sanitizeUri } from 'micromark-util-sanitize-uri'
import { isUrlAllowed } from '../../src/html-attributes.ts'
import type { ImportDiagnostic } from './kit.ts'
import { AUTHORED_URL_CHAR } from './gfm-destinations.ts'
import { angleAutolinkHref } from './character-references.ts'

interface LinkFrame {
  entry?: ImportDiagnostic
  label?: string
  reference?: string
  resource: boolean
  url?: string | null
}

interface DefinitionState { label?: string, url?: string | null }

function tokenText(source: string, token: Token): string {
  return decodeString(source.slice(token.start.offset, token.end.offset))
}

function tokenRaw(source: string, token: Token): string {
  return source.slice(token.start.offset, token.end.offset)
}

function safeUrl(source: string, token: Token): string | null {
  const raw = tokenRaw(source, token)
  const url = tokenText(source, token)
  if (!isUrlAllowed(url)) return null
  return AUTHORED_URL_CHAR.test(raw) ? url.replaceAll(' ', '%20') : normalizeUri(url)
}

function definitionEnter(state: DefinitionState, source: string, token: Token): void {
  if (token.type === 'definitionLabelString') state.label = normalizeIdentifier(tokenRaw(source, token))
  if (token.type === 'definitionDestination') state.url = ''
  if (token.type === 'definitionDestinationString') state.url = safeUrl(source, token)
}

function definitionUrls(events: readonly Event[], source: string): Map<string, string | null> {
  const definitions = new Map<string, string | null>()
  const state: DefinitionState = {}
  for (const [kind, token] of events) {
    if (kind === 'enter') definitionEnter(state, source, token)
    if (kind === 'exit' && token.type === 'definition') {
      if (state.label !== undefined && state.url !== undefined && !definitions.has(state.label))
        definitions.set(state.label, state.url)
      delete state.label
      delete state.url
    }
  }
  return definitions
}

function recordLink(frame: LinkFrame | undefined, definitions: ReadonlyMap<string, string | null>,
  urls: Map<ImportDiagnostic, string | null>): void {
  if (frame?.entry === undefined) return
  const url = frame.url !== undefined ? frame.url : frame.resource ? '' : definitions.get(frame.reference ?? frame.label ?? '')
  if (url !== undefined) urls.set(frame.entry, url)
}

interface LinkScan { frames: LinkFrame[], nextAssessment: number }

function standaloneUrl(source: string, token: Token, tableFootnotes?: ReadonlyMap<string, string>): string {
  const raw = tokenRaw(source, token)
  if (token.type === 'gfmFootnoteCall') {
    const key = sanitizeUri(normalizeIdentifier(raw.slice(2, -1)).toLowerCase())
    return tableFootnotes?.get(key) ?? key
  }
  if (token.type === 'autolink') return angleAutolinkHref(raw.slice(1, -1))
  const url = raw.startsWith('www.') ? `http://${raw}` : !raw.includes(':') && raw.includes('@')
    ? `mailto:${raw}` : raw
  return normalizeUri(url)
}

function updateLinkFrame(frame: LinkFrame, token: Token, source: string): void {
  if (token.type === 'labelText') frame.label = normalizeIdentifier(tokenRaw(source, token))
  if (token.type === 'referenceString' && token.start.offset < token.end.offset)
    frame.reference = normalizeIdentifier(tokenRaw(source, token))
  if (token.type === 'resource') frame.resource = true
  if (token.type === 'resourceDestinationString') frame.url = safeUrl(source, token)
}

function linkEnter(scan: LinkScan, token: Token, assessments: readonly ImportDiagnostic[], source: string,
  urls: Map<ImportDiagnostic, string | null>, tableFootnotes?: ReadonlyMap<string, string>): void {
  const entry = assessments[scan.nextAssessment]
  const matched = entry?.foreignType === token.type ? entry : undefined
  if (matched !== undefined) scan.nextAssessment++
  if (matched !== undefined && (token.type === 'autolink' || token.type === 'literalAutolink' ||
    token.type === 'gfmFootnoteCall')) urls.set(matched, standaloneUrl(source, token, tableFootnotes))
  if (token.type === 'link' || token.type === 'image')
    scan.frames.push({ ...(matched === undefined ? {} : { entry: matched }), resource: false })
  const frame = scan.frames.at(-1)
  if (frame !== undefined) updateLinkFrame(frame, token, source)
}

/** Source destinations are read only when an HTML import reports a denied URL. */
export function gfmDestinationUrls(events: readonly Event[], assessments: readonly ImportDiagnostic[], source: string,
  tableFootnotes?: ReadonlyMap<string, string>):
  Map<ImportDiagnostic, string | null> {
  const definitions = definitionUrls(events, source)
  const urls = new Map<ImportDiagnostic, string | null>()
  const scan: LinkScan = { frames: [], nextAssessment: 0 }
  for (const [kind, token] of events) {
    if (kind === 'exit') {
      if (token.type === 'link' || token.type === 'image') recordLink(scan.frames.pop(), definitions, urls)
      continue
    }
    linkEnter(scan, token, assessments, source, urls, tableFootnotes)
  }
  return urls
}
