// Abbreviation definitions through the hub (carve#7193): the definition lines a Markdown paragraph holds, read back
// from the source and restored as definitions in the imported tree.
import { type CompileContext, type HtmlExtension } from 'micromark-util-types'
import { micromarkLinear } from './micromark-linear.ts'
import { gfm } from 'micromark-extension-gfm'
import { gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'
import { type DocumentNode, parseTree, writeWithDiagnostics } from '../../src/index.ts'
import { writerHasLoss, writeTreeWithStats } from '../../src/write.ts'
import { foldLabel } from '../../src/ast-attributes.ts'
import { type ImportResult } from './kit.ts'
import { importHtml } from './html.ts'
import { gfmStrikeFlanks } from './gfm-strike-flanks.ts'
import { gfmAutolinkTail } from './gfm-autolink-tail.ts'
import { type GfmReferences, gfmReferences, restoreGfmReferences } from './gfm-references.ts'
import type { AbbreviationEvidence, AbbreviationLine, AbbreviationParagraph } from './hub-sink.ts'
import { parsedEvents } from './hub-markdown-patches.ts'
import { append } from '../../src/append.ts'

interface AbbreviationState {
  at: number, deferred: DocumentNode['children'], references: GfmReferences | undefined, restored: [number, number][]
  definitions?: Map<string, string[]>
}

function paragraphLines(node: unknown): AbbreviationLine[] | undefined {
  if (node === null || typeof node !== 'object' || Reflect.get(node, 'type') !== 'paragraph') return undefined
  const children: unknown = Reflect.get(node, 'children')
  if (!Array.isArray(children)) return undefined
  const lines: AbbreviationLine[] = [{ parts: [] }]
  for (const child of children) {
    const type: unknown = child !== null && typeof child === 'object' ? Reflect.get(child, 'type') : undefined
    if (type === 'soft_break' || type === 'hard_break') {
      lines[lines.length - 1]!.separator = child
      lines.push({ parts: [] })
    } else lines[lines.length - 1]!.parts.push(child)
  }
  return lines
}

function definitionLineText(line: AbbreviationLine): string | undefined {
  const part = line.parts[0]
  return line.parts.length === 1 && part !== null && typeof part === 'object' && Reflect.get(part, 'type') === 'text'
    ? Reflect.get(part, 'value') as string : undefined
}

function parsedAbbreviationDefinitions(value: string): DocumentNode['children'] | undefined {
  const parsed = parseTree(`${value}\n`, { positions: false }).document.children
  return parsed.length > 0 && parsed.every(node => node.type === 'abbreviation_def') ? parsed : undefined
}

/** Micromark removes backslashes before ASCII punctuation in paragraph text. */
function decodedGfmEscapes(value: string): string {
  return value.replace(/\\([\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E])/gu, '$1')
}

/** A formatted expansion follows the same GFM-to-HTML import path as ordinary inline content. */
function rawAbbreviationSource(line: AbbreviationLine): string {
  const document = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: line.parts }] } as DocumentNode
  return writeWithDiagnostics(document).source.trimEnd().replace(/^\\\*/u, '*')
}

function recordAbbreviationStrikeTag(
  tag: RegExpMatchArray, open: { name: string, start: number, end: number, plain: boolean }[], spans: [number, number][],
): void {
  const name = tag[1]?.toLowerCase()
  if (name !== 'del' && name !== 's') return
  const start = tag.index!
  const end = start + tag[0].length
  if (tag[0].startsWith('</')) {
    const prior = open.at(-1)
    if (prior?.name !== name) return
    open.pop()
    if (prior.plain) spans.push([prior.start, prior.end], [start, end])
  } else if (!tag[0].endsWith('/>')) {
    const plain = tag[0].toLowerCase() === `<${name}>`
    open.push({ name, start, end, plain })
  }
}

/** The source ranges of paired strike tags; tag-looking text in quoted attributes does not count. */
function abbreviationStrikeSpans(html: string): [number, number][] {
  const tags = html.matchAll(/<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gu)
  const open: { name: string, start: number, end: number, plain: boolean }[] = []
  const spans: [number, number][] = []
  for (const tag of tags) recordAbbreviationStrikeTag(tag, open, spans)
  return spans
}

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea'])

function updateProtectedTags(stack: string[], name: string, tag: string): void {
  const top = stack.at(-1)
  // Inside raw text only the element's own closer is a tag.
  if (top !== undefined && RAW_TEXT_TAGS.has(top)) {
    if (tag.startsWith('</') && name === top) stack.pop()
    return
  }
  if (tag.startsWith('</')) {
    if (stack.at(-1) === name) stack.pop()
  } else if (!tag.endsWith('/>')) stack.push(name)
}

/** Replace only matched strike elements, leaving tag-looking attribute text and unpaired raw tags intact. */
function abbreviationStrikeHtml(html: string, marker: string): string {
  const spans = abbreviationStrikeSpans(html)
  if (spans.length === 0) return html
  spans.sort((a, b) => a[0] - b[0])
  let result = ''
  let at = 0
  for (const [start, end] of spans) {
    result += html.slice(at, start) + marker
    at = end
  }
  return result + html.slice(at)
}

/** An authored HTML break remains raw inline syntax inside a one-line definition. */
function abbreviationBreakTags(html: string): string[] {
  const tags: string[] = []
  const protectedTags: string[] = []
  for (const match of html.matchAll(/<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gu)) {
    const name = match[1]?.toLowerCase()
    if (name === 'code' || name === 'pre' || name === 'script' || name === 'style' || name === 'textarea') {
      updateProtectedTags(protectedTags, name, match[0])
    } else if (name === 'br' && protectedTags.length === 0 && !match[0].startsWith('</')) tags.push(match[0])
  }
  return tags
}

function abbreviationInlineBreaks(source: string, html: string): string | undefined {
  const tags = abbreviationBreakTags(html)
  const breaks = source.match(/\\\n/gu)?.length ?? 0
  if (tags.length !== breaks) return source.includes('\n') ? undefined : source
  for (const tag of tags) {
    source = source.replace('\\\n', abbreviationRawTag(tag))
  }
  return source
}

function abbreviationRawTag(tag: string): string {
  const fence = '`'.repeat(1 + (tag.match(/`+/gu) ?? []).reduce((length, run) => Math.max(length, run.length), 0))
  return `${fence}${tag}${fence}{=html}`
}

/** An HTML comment in an expansion stays raw inline HTML, as in 0.1; the HTML importer would drop it. */
function abbreviationRawComments(raw: { html: string, markers: [string, string][] }): { html: string, markers: [string, string][] } {
  if (!raw.html.includes('<!--')) return raw
  let base = '\uE200'
  while (raw.html.includes(base)) base += '\uE201'
  const markers = [...raw.markers]
  // Tags are matched too, so comment-like text inside a quoted attribute value stays literal.
  const html = raw.html.replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9:-]*\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gu, comment => {
    if (!comment.startsWith('<!--')) return comment
    const token = `${base}${markers.length}${base}`
    markers.push([token, abbreviationRawTag(comment)])
    return token
  })
  return { html, markers }
}

/** The tags the 0.1 GFM bridge read in an expansion, and only without attributes. */
const ABBREVIATION_READ_TAG = /^<\/?(?:b|code|del|em|i|ins|mark|s|strong|sub|sup|u)>$/iu

/** Pops the opener a closer names, and returns it only when the closer crosses no other opener. */
interface AbbreviationOpenTag { name: string, at: number, strikeInside: boolean }

function abbreviationPairOpener(open: AbbreviationOpenTag[], name: string): AbbreviationOpenTag | undefined {
  let depth = open.length - 1
  while (depth >= 0 && open[depth]!.name !== name) depth--
  if (depth < 0) return undefined
  const crossed = open.splice(depth)
  return crossed.length === 1 ? crossed[0] : undefined
}

/** An empty pair, code holding any element or comment, and a strike holding a strike stay raw. */
function abbreviationPairRead(opener: AbbreviationOpenTag, content: string): boolean {
  if (content === '') return false
  if (opener.name === 'code') return !content.includes('<')
  return !(opener.strikeInside && (opener.name === 'del' || opener.name === 's'))
}

/**
 * Which tags are read: only properly nested, non-empty pairs of attribute-less read tags. An unpaired or misnested read
 * tag stays raw, as does every opener a misnested closer crosses.
 */
function abbreviationReadTags(tags: readonly { tag: string, name: string | undefined, start: number, end: number }[],
  html: string, authored: string): boolean[] {
  const read = tags.map(() => false)
  const open: AbbreviationOpenTag[] = []
  for (const [at, { tag, name }] of tags.entries()) {
    if (name === undefined || !ABBREVIATION_READ_TAG.test(tag)) continue
    if (!tag.startsWith('</')) {
      open.push({ name, at, strikeInside: false })
      continue
    }
    const opener = abbreviationPairOpener(open, name)
    if (opener === undefined) continue
    if (name === 'del' || name === 's') for (const outer of open) outer.strikeInside = true
    if (abbreviationPairRead(opener, html.slice(tags[opener.at]!.end, tags[at]!.start).replaceAll(authored, ''))) {
      read[opener.at] = read[at] = true
    }
  }
  return read
}

/**
 * Any other authored tag stays raw inline HTML, as in 0.1; the rest of the expansion is read. Only authored tags count:
 * they carry the authored mark, while links and images render as unmarked tags.
 */
function abbreviationRawUnknownTags(raw: { html: string, markers: [string, string][] }, authored: string):
  { html: string, markers: [string, string][] } {
  const match = /^<p>([\s\S]*)<\/p>\n?$/u.exec(raw.html)
  if (!raw.html.includes(authored) || match === null || !match[1]!.includes('<')) return raw
  let base = '\uE400'
  while (raw.html.includes(base)) base += '\uE401'
  const markers = [...raw.markers]
  const tags = new RegExp(`(?<=${authored})(?:<\\?[\\s\\S]*?\\?>|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<![A-Za-z][^>]*>`
    + `|<\\/?([A-Za-z][A-Za-z0-9:-]*)\\b(?:[^<>"']|"[^"]*"|'[^']*')*>)`, 'gu')
  const found = [...match[1]!.matchAll(tags)]
  const read = abbreviationReadTags(found.map(tag => ({
    tag: tag[0], name: tag[1]?.toLowerCase(), start: tag.index, end: tag.index + tag[0].length,
  })), match[1]!, authored)
  let at = 0
  const inner = match[1]!.replace(tags, (tag: string) => {
    if (read[at++] === true) return tag
    const token = `${base}${markers.length}${base}`
    markers.push([token, abbreviationRawTag(tag)])
    return token
  })
  return { html: `<p>${inner}</p>`, markers }
}

/** Prefixes authored inline HTML with a mark, so it stays apart from tags generated for links and images. */
function authoredHtmlMark(mark: { value: string, count: number }): HtmlExtension {
  return { enter: { htmlText(this: CompileContext) { mark.count++; this.raw(mark.value); this.setData('ignoreEncode', true) } } }
}

/** The expansion as HTML with authored tags marked; a decoded character reference can collide with the mark. */
function markedExpansionHtml(source: string, expansion: string): { html: string, authored: string } {
  let authored = '\uE500'
  for (;;) {
    while (expansion.includes(authored)) authored += '\uE501'
    const mark = { value: authored, count: 0 }
    const html = micromarkLinear(source, { allowDangerousHtml: true, extensions: [gfm(), gfmStrikeFlanks(), gfmAutolinkTail()],
      htmlExtensions: [gfmStrikethroughHtml(), authoredHtmlMark(mark)] })
    if (html.split(authored).length - 1 === mark.count) return { html, authored }
    authored += '\uE501'
  }
}

const BRACKETED_LABEL = /\[((?:\\[^]|[^\\[\]])*)\]/gu
const DEFINITION_LABEL = /^\[((?:\\[^]|[^\\[\]])*)\]:/u

function labelKey(label: string): string { return normalizeIdentifier(label).toLowerCase() }

/** Each expansion re-reads only the definitions its bracketed text can name; '' holds those whose label was not read. */
function definitionsByLabel(sources: readonly string[]): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const source of sources) {
    const label = DEFINITION_LABEL.exec(source)?.[1]
    const key = label === undefined ? '' : labelKey(label)
    const entries = found.get(key)
    if (entries === undefined) found.set(key, [source])
    else entries.push(source)
  }
  return found
}

function releasedForm(kind: 'link' | 'image', form: 'full' | 'collapsed' | 'shortcut'): 'full' | 'collapsed' {
  return kind === 'image' || form === 'full' ? 'full' : 'collapsed'
}

/** The document's reference definitions follow the expansion, so its reference links resolve as in the document. */
function expansionReferences(
  source: string, definitions: ReadonlyMap<string, string[]>,
): { source: string, references?: GfmReferences } {
  const used = new Set<string>()
  for (const match of source.matchAll(BRACKETED_LABEL)) for (const entry of definitions.get(labelKey(match[1]!)) ?? []) used.add(entry)
  for (const entry of definitions.get('') ?? []) used.add(entry)
  if (used.size === 0) return { source }
  const withDefinitions = `${source}\n\n${[...used].join('\n\n')}\n`
  const events = parsedEvents(withDefinitions, { extensions: [gfm(), gfmStrikeFlanks(), gfmAutolinkTail()] })
  const found = gfmReferences(events, withDefinitions, false)
  // Strike markers change link text, so links match in order; 0.1 wrote image references in full and links collapsed.
  const media = found.media.map(entry => entry.kind === 'autolink' ? entry
    : { ...entry, matchByOrder: true, ...(entry.form === undefined ? {} : { form: releasedForm(entry.kind, entry.form) }) })
  return { source: withDefinitions, references: { ...found, media, definitions: [] } }
}

/** A temporary expansion has its document definitions in the caller, outside this fragment. */
function contextualAbbreviationSource(imported: ImportResult, references: GfmReferences | undefined): string | undefined {
  if (imported.diagnostics.length === 0) return imported.source
  if (imported.diagnostics.some(entry => entry.code !== 'field-unspellable')) return undefined
  const keys = new Set(references?.media.flatMap(entry => entry.key === undefined ? [] : [foldLabel(entry.key)]) ?? [])
  if (keys.size === 0) return undefined
  const contextual = writeTreeWithStats(imported.tree, undefined, 'plan', true, keys).output
  return writerHasLoss(contextual.diagnostics) ? undefined : contextual.source
}

function formattedAbbreviationSource(value: string, line: AbbreviationLine, definitions: ReadonlyMap<string, string[]>): string {
  const match = /^(\*\[[^\]]+\]:[ \t]*)(.*)$/u.exec(value)
  if (match === null) return value
  const expansion = match[2]!
  let prefix = '\uE200'
  while (expansion.includes(prefix)) prefix += '\uE201'
  prefix += ' '
  const { source, references } = expansionReferences(`${prefix}${expansion}`, definitions)
  const { html: withPrefix, authored } = markedExpansionHtml(source, expansion)
  if (!withPrefix.startsWith(`<p>${prefix}`)) return rawAbbreviationSource(line)
  const rendered = `<p>${withPrefix.slice(prefix.length + 3)}`
  let marker = '\uE000'
  while (rendered.includes(marker)) marker += '\uE001'
  const raw = abbreviationRawComments(abbreviationRawUnknownTags({ html: rendered, markers: [] }, authored))
  raw.html = raw.html.replaceAll(authored, '')
  raw.html = abbreviationStrikeHtml(raw.html, marker)
  const imported = importHtml(raw.html, false, references === undefined ? { sourceForms: true }
    : { sourceForms: true, finish: children => { restoreGfmReferences(children, references); return children } })
  const contextual = contextualAbbreviationSource(imported, references)
  if (contextual === undefined) return rawAbbreviationSource(line)
  const inline = abbreviationInlineBreaks(contextual.trimEnd(), raw.html)
  if (inline === undefined) return rawAbbreviationSource(line)
  let normalized = inline.replaceAll(marker, '~')
  for (const [token, tag] of raw.markers) normalized = normalized.replaceAll(token, () => tag)
  return `${match[1]}${normalized}`
}

/** The 0.1 GFM bridge leaves an authored strong run in a definition-shaped paragraph. */
function hasStrongInline(parts: readonly unknown[]): boolean {
  const pending = [...parts]
  while (pending.length > 0) {
    const part = pending.pop()
    if (part === null || typeof part !== 'object') continue
    if (Reflect.get(part, 'type') === 'strong') return true
    const children: unknown = Reflect.get(part, 'children')
    if (Array.isArray(children)) append(pending, children as unknown[])
  }
  return false
}

function evidenceLineMatches(line: AbbreviationLine, expected: AbbreviationEvidence): boolean {
  if (definitionLineText(line) === decodedGfmEscapes(expected.value)) return true
  const prefix = /^(\*\[[^\]]+\]:[ \t]*)/u.exec(expected.value)?.[1]
  const first = line.parts[0]
  if (prefix === undefined || first === null || typeof first !== 'object') return false
  if (Reflect.get(first, 'type') === 'text') {
    return (Reflect.get(first, 'value') as string).startsWith(decodedGfmEscapes(prefix))
  }
  // A later emphasis marker can pair with the opening `*` of an authored definition.
  const children: unknown = Reflect.get(first, 'children')
  const lead: unknown = Array.isArray(children) ? children[0] : undefined
  return Reflect.get(first, 'type') === 'emphasis' && lead !== null && typeof lead === 'object' &&
    Reflect.get(lead, 'type') === 'text' && (Reflect.get(lead, 'value') as string).startsWith(prefix.slice(1))
}

function evidenceMatches(lines: readonly AbbreviationLine[], evidence: AbbreviationParagraph): boolean {
  if (lines.length !== evidence.lines.length) return false
  let matched = false
  for (let i = 0; i < lines.length; i++) {
    const expected = evidence.lines[i]
    if (expected === undefined) continue
    if (!evidenceLineMatches(lines[i]!, expected)) return false
    matched = true
  }
  return matched
}

function paragraphRun(node: object, lines: readonly AbbreviationLine[]): unknown {
  const children: unknown[] = []
  for (let i = 0; i < lines.length; i++) {
    append(children, lines[i]!.parts)
    if (i + 1 < lines.length && lines[i]!.separator !== undefined) children.push(lines[i]!.separator)
  }
  return { ...node, children }
}

function appendParagraphRun(result: unknown[], node: object, pending: readonly AbbreviationLine[]): void {
  if (pending.length > 0) result.push(paragraphRun(node, pending))
}

function definitionsForLine(
  line: AbbreviationLine, candidate: AbbreviationEvidence | undefined, state: AbbreviationState,
): DocumentNode['children'] | undefined {
  if (candidate?.authored !== true || hasStrongInline(line.parts)) return undefined
  if (line.parts.length <= 1) return parsedAbbreviationDefinitions(candidate.value)
  state.definitions ??= definitionsByLabel(state.references?.definitionSources ?? [])
  const value = formattedAbbreviationSource(candidate.raw, line, state.definitions)
  return parsedAbbreviationDefinitions(value)
}

function restoredParagraph(
  node: object, lines: readonly AbbreviationLine[], evidence: AbbreviationParagraph, state: AbbreviationState, root: boolean,
): unknown[] | undefined {
  const result: unknown[] = []
  const pending: AbbreviationLine[] = []
  const delayed: DocumentNode['children'] = []
  let restored = false
  for (let i = 0; i < lines.length; i++) {
    const definitions = definitionsForLine(lines[i]!, evidence.lines[i], state)
    if (definitions === undefined) { pending.push(lines[i]!); continue }
    restored = true
    state.restored.push([evidence.lines[i]!.start, evidence.lines[i]!.end])
    if (pending.length > 0) append(delayed, definitions)
    else if (root) append(result, definitions)
    else append(state.deferred, definitions)
  }
  appendParagraphRun(result, node, pending)
  if (root) append(result, delayed)
  else append(state.deferred, delayed)
  return restored ? result : undefined
}

function appendRestoredParagraph(
  result: unknown[], node: unknown, evidence: readonly AbbreviationParagraph[], state: AbbreviationState, root: boolean,
): boolean {
  const lines = paragraphLines(node)
  const next = evidence[state.at]
  if (lines === undefined || next === undefined || !evidenceMatches(lines, next)) return false
  state.at++
  const restored = restoredParagraph(node as object, lines, next, state, root)
  if (restored === undefined) return false
  append(result, restored)
  return true
}

function appendRestoredBranch(
  result: unknown[], node: unknown, evidence: readonly AbbreviationParagraph[], state: AbbreviationState,
): void {
  if (node !== null && typeof node === 'object') {
    const children: unknown = Reflect.get(node, 'children')
    if (Array.isArray(children)) {
      const nested = restoreDefinitionChildren(children, evidence, state, false)
      result.push({ ...node, children: nested })
      return
    }
  }
  result.push(node)
}

function restoreDefinitionChildren(
  nodes: readonly unknown[], evidence: readonly AbbreviationParagraph[], state: AbbreviationState, root: boolean,
): unknown[] {
  const result: unknown[] = []
  for (const node of nodes) {
    if (!appendRestoredParagraph(result, node, evidence, state, root)) appendRestoredBranch(result, node, evidence, state)
    if (root && state.deferred.length > 0) append(result, state.deferred.splice(0))
  }
  return result
}

function mediaOutside(media: GfmReferences['media'], ranges: [number, number][]): GfmReferences['media'] {
  ranges.sort((a, b) => a[0] - b[0])
  let range = 0
  return media.filter(entry => {
    while (range < ranges.length && ranges[range]![1] <= entry.at) range++
    return range === ranges.length || entry.at < ranges[range]![0]
  })
}

export function restoreAbbreviationDefinitions(
  children: DocumentNode['children'], evidence: readonly AbbreviationParagraph[], references: GfmReferences | undefined,
): DocumentNode['children'] {
  const state: AbbreviationState = { at: 0, deferred: [], references, restored: [] }
  const restored = restoreDefinitionChildren(children, evidence, state, true) as DocumentNode['children']
  // The links of a restored line are gone from the tree; their sources must not pair with later links.
  if (references !== undefined && state.restored.length > 0) references.media = mediaOutside(references.media, state.restored)
  return restored
}
