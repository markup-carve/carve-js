// Lint through includes (C2-N-085 to C2-N-087): every Carve include the expansion accepted is linted over the source it
// parsed, and each finding names its file, a range in that file and a tree path through the includes that reached it.
import { cloneTree, forEachSlot, type DocumentNode, type IncludeNode, type Node } from '../src/ast.ts'
import { parse, parseWithDiagnostics, resolveTree } from '../src/api.ts'
import { pushReversed } from '../src/arrays.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type IncludeConfig, includeSettings, type IncludeResolver, type IncludeSettings } from '../src/include-settings.ts'
import { fileLines, type LineRange, lineRange, regionRange } from '../src/include-source.ts'
import { CarveOptionError } from '../src/options.ts'
import { unitBytes, utf8Length } from '../src/positions.ts'
import { usedNames } from './snippets.ts'
import { type LintResult } from './types.ts'
import { holdsSnippetUse, snippetRegistry } from '../src/snippet-expand.ts'

// C2-B-165: offsets count a leading byte-order mark, so the text keeps it.
const DECODER = new TextDecoder('utf-8', { ignoreBOM: true })

/** The text the resolver returned for each id, as the expansion read it. */
function recording(config: IncludeSettings, texts: Map<string, string>): IncludeConfig {
  const resolver: IncludeResolver = (request) => {
    const answer = config.resolver(request)
    if ('text' in answer) texts.set(answer.id, typeof answer.text === 'string' ? answer.text : DECODER.decode(answer.text))
    return answer
  }
  const { depth, bytes, count, maxDiagnostics } = config
  const out: IncludeConfig = { resolver, depth, bytes, count, maxDiagnostics }
  if (config.file !== undefined) out.file = config.file
  return out
}

/** C2-N-086: the lines the expansion parsed, or all of them. */
function parsedLines(node: IncludeNode, text: string): LineRange {
  const lines = fileLines(text)
  const all = { from: 0, to: lines.starts.length }
  const options = node.options
  if (options?.lines !== undefined) return lineRange(options.lines, all.to) ?? all
  if (options?.region === undefined) return all
  const range = regionRange(text, lines, options.region, false)
  return typeof range === 'string' ? all : range
}

/** C2-N-086: for a section, the lines from the first selected block through the last one. */
function sectionLines(node: IncludeNode): LineRange | null {
  const blocks = (node.children ?? []).filter((child) => child.pos !== undefined && child.type !== 'link_reference_definition' &&
    child.type !== 'footnote' && child.type !== 'abbreviation_def' && child.type !== 'citation_definition' &&
    child.type !== 'snippet_definition')
  const first = blocks[0]?.pos
  const last = blocks.at(-1)?.pos
  return first === undefined || last === undefined ? null : { from: first.startLine - 1, to: last.endLine }
}

interface Visit {
  texts: ReadonlyMap<string, string>
  lintFile: (source: string, leading: boolean) => Diagnostic[]
  lintPayload: (text: string, node: Node, path: string) => Diagnostic[]
  references: ReferenceFindings
  seen: Set<string>
  out: Diagnostic[]
  codePaths: string[]
  /** The part of each expanded Carve include that was linted, by the path of the include. */
  parts: { path: string, text: string, part: Linted }[]
}

interface ReferenceScope {
  outer: ReferenceScope | null
  links: Map<string, { node: Node, file: string }>
  notes: Map<string, { node: Node, file: string }>
}

interface ReferenceFindings {
  observed: Set<string>
  unresolved: Set<string>
  used: Set<string>
  /** C2-N-096: the snippet names the uses of the expanded tree name, across its files. */
  snippets: Set<string>
  /** The file and start of each definition that loses to an earlier one of its name, which takes no unused hint. */
  losing: Set<string>
}

function referenceKey(file: string, node: Node, code: string): string | null {
  return node.pos === undefined ? null : `${file}\u0000${node.pos.startOffset}\u0000${code}`
}

function diagnosticKey(entry: Diagnostic): string {
  return `${entry.file ?? ''}\u0000${entry.range?.startOffset ?? 0}\u0000${entry.code}`
}

/** What tells two findings apart; a file included twice repeats a finding with only another path and include chain. */
export function findingKey(entry: Diagnostic): string {
  return JSON.stringify([entry.file, entry.code, entry.severity, entry.channel, entry.message,
    entry.range?.startOffset, entry.range?.endOffset])
}

function scopeOf(children: readonly Node[], file: string, outer: ReferenceScope | null): ReferenceScope {
  const scope: ReferenceScope = { outer, links: new Map(), notes: new Map() }
  for (const node of children) {
    if (node.type === 'link_reference_definition' && !scope.links.has(node.key)) scope.links.set(node.key, { node, file })
    if (node.type === 'footnote' && !scope.notes.has(node.key)) scope.notes.set(node.key, { node, file })
  }
  return scope
}

function definition(scope: ReferenceScope, key: string, kind: 'links' | 'notes'): { node: Node, file: string } | undefined {
  for (let at: ReferenceScope | null = scope; at !== null; at = at.outer) {
    const found = at[kind].get(key)
    if (found !== undefined) return found
  }
  return undefined
}

function isResolved(node: Node, inSnippet: boolean, target: { node: Node, file: string } | undefined): boolean {
  if (node.type === 'footnote_ref') return node.number !== undefined || (inSnippet && target !== undefined)
  if (node.type === 'link') return node.href !== undefined
  return node.type === 'image' && node.src !== undefined
}

function recordReference(node: Node, file: string, inclusion: string, scope: ReferenceScope,
  found: ReferenceFindings, inSnippet: boolean): void {
  if (node.type !== 'link' && node.type !== 'image' && node.type !== 'footnote_ref') return
  const note = node.type === 'footnote_ref'
  const location = referenceKey(file, node, note ? 'unresolved-footnote' : 'unresolved-reference-link')
  if (location === null) return
  const occurrence = `${location}\u0000${inclusion}`
  found.observed.add(occurrence)
  const target = node.key === undefined ? undefined : definition(scope, node.key, note ? 'notes' : 'links')
  if (!isResolved(node, inSnippet, target)) {
    found.unresolved.add(occurrence)
    return
  }
  if (node.key === undefined) return
  if (target === undefined) return
  if (note && inSnippet) return
  const used = referenceKey(target.file, target.node,
    note ? 'unused-footnote-definition' : 'unused-link-reference-definition')
  if (used !== null) found.used.add(used)
}

/**
 * Calls `enter` for `root` and every node below it in document order. `enter` gives the context of the node's `children`;
 * its other slots keep the context of the node. A chain of includes is deeper than the call stack (C2-A-171).
 */
function walkWithin<C>(root: Node, start: C, enter: (node: Node, path: string, context: C) => C): void {
  const pending = [{ node: root, path: '', context: start }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, path, context } = next
    const inner = enter(node, path, context)
    const below: typeof pending = []
    forEachSlot(node, (nodes, step, single) => {
      const around = step === 'children' ? inner : context
      nodes.forEach((child, index) => {
        below.push({ node: child, path: single ? `${path}/${step}` : `${path}/${step}/${index}`, context: around })
      })
    })
    pushReversed(pending, below)
  }
}

interface ReferencePlace { file: string, inclusion: string, scope: ReferenceScope, inSnippet: boolean }

function walkReferences(document: DocumentNode, scope: ReferenceScope, found: ReferenceFindings): void {
  walkWithin<ReferencePlace>(document, { file: '', inclusion: '', scope, inSnippet: false }, (node, path, at) => {
    recordReference(node, at.file, at.inclusion, at.scope, found, at.inSnippet)
    if (node.type === 'snippet_definition') return { ...at, inSnippet: true }
    if (node.type !== 'include' || node.children === undefined) return at
    const file = node.file ?? at.file
    return { ...at, file, inclusion: path, scope: scopeOf(node.children, file, at.scope) }
  })
}

/** The source file of each note definition in a resolved render view. */
function noteFiles(document: Node): Map<Node, string> {
  const files = new Map<Node, string>()
  walkWithin(document, '', (node, _path, file) => {
    if (node.type === 'footnote') files.set(node, file)
    return node.type === 'include' ? node.file ?? file : file
  })
  return files
}

/** The resolved expansion decides which file's definition a reference actually uses (C2-N-054, C2-N-055). */
function referenceFindings(document: DocumentNode): ReferenceFindings {
  const found: ReferenceFindings = { observed: new Set(), unresolved: new Set(), used: new Set(), snippets: usedNames(document),
    losing: new Set() }
  const root = scopeOf(document.children, '', null)
  walkReferences(document, root, found)
  if (holdsSnippetUse(document)) {
    const view = cloneTree(document)
    const resolved = resolveTree(view)
    const files = noteFiles(resolved.document)
    for (const note of resolved.resolution.notes) {
      if (note.definition === null) continue
      const file = files.get(note.definition)
      if (file === undefined) continue
      const key = referenceKey(file, note.definition, 'unused-footnote-definition')
      if (key !== null) found.used.add(key)
    }
  }
  return found
}

const RECONCILED: ReadonlySet<string> = new Set(['unresolved-reference-link', 'unresolved-footnote',
  'unused-link-reference-definition', 'unused-footnote-definition', 'unused-snippet'])

/** The file and start of the `$` of each winning snippet definition, as a lint finding about it names them. */
function winningKeys(document: DocumentNode): string[] {
  return [...snippetRegistry(document).values()].flatMap(({ definition, include }) => definition.pos === undefined ? []
    : [`${include?.file ?? ''}\u0000${definition.pos.startOffset + 1}`])
}

const SNIPPET_NAME = /"\$([^"]+)"/u

function reconciled(entry: Diagnostic, found: ReferenceFindings, inclusion = ''): boolean {
  const key = diagnosticKey(entry)
  if (entry.code === 'unresolved-reference-link' || entry.code === 'unresolved-footnote') {
    const occurrence = `${key}\u0000${inclusion}`
    return !found.observed.has(occurrence) || found.unresolved.has(occurrence)
  }
  if (entry.code === 'unused-link-reference-definition' || entry.code === 'unused-footnote-definition') {
    return !found.used.has(key)
  }
  // A definition of one file that another file of the expansion uses is used.
  if (entry.code === 'unused-snippet') {
    if (found.losing.has(`${entry.file ?? ''}\u0000${entry.range?.startOffset ?? -1}`)) return false
    return !found.snippets.has(SNIPPET_NAME.exec(entry.message)?.[1] ?? '')
  }
  return true
}

function lineOfByte(text: string, byte: number): number {
  let line = 1
  let bytes = 0
  for (let at = 0; at < text.length && bytes < byte; at++) {
    bytes += unitBytes(text, at)
    if (text.charCodeAt(at) === 0x0a) line++
  }
  return line
}

/** The part of the file that is linted, and the bytes before it. */
interface Linted {
  leading: boolean
  source: string
  shift: number
  /** C2-N-086: for a section, the lines whose findings are kept. */
  kept: LineRange | null
  /** C2-N-087: for a section, the path of each selected block in the file's own tree, to its path under the include. */
  paths: ReadonlyMap<string, string> | null
}

function placeKey(node: Node): string | null {
  const pos = node.pos
  return pos === undefined ? null : `${node.type}\u0000${pos.startOffset}\u0000${pos.endOffset}`
}

function eachPath(node: Node, path: string, visit: (node: Node, path: string) => void): void {
  visit(node, path)
  forEachSlot(node, (nodes, step, single) => {
    if (single) eachPath(nodes[0]!, `${path}/${step}`, visit)
    else nodes.forEach((child, index) => eachPath(child, `${path}/${step}/${index}`, visit))
  })
}

/** C2-N-087: a selected block keeps its place in the file, so its path in the file's tree is found by that place. */
function sectionPaths(node: IncludeNode, text: string): Map<string, string> {
  const places = new Map<string, string>()
  eachPath(parse(text), '', (block, path) => {
    const key = placeKey(block)
    if (key !== null && !places.has(key)) places.set(key, path)
  })
  const paths = new Map<string, string>()
  ;(node.children ?? []).forEach((child, index) => {
    const key = placeKey(child)
    const path = key === null ? undefined : places.get(key)
    if (path !== undefined) paths.set(path, `/children/${index}`)
  })
  return paths
}

/** The path under the include of a finding at `path` in the file's own tree, by the longest selected block around it. */
function pathUnder(paths: ReadonlyMap<string, string>, path: string): string | null {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    const under = paths.get(path.slice(0, end))
    if (under !== undefined) return under + path.slice(end)
  }
  return null
}

function lintedPart(node: IncludeNode, text: string): Linted {
  const lines = fileLines(text)
  if (node.section !== undefined) {
    return { source: text, shift: 0, leading: true, kept: sectionLines(node), paths: sectionPaths(node, text) }
  }
  const range = parsedLines(node, text)
  if (range.from === 0 && range.to === lines.starts.length) {
    return { source: text, shift: 0, leading: true, kept: null, paths: null }
  }
  if (range.from >= range.to) return { source: '', shift: 0, leading: false, kept: null, paths: null }
  const start = lines.starts[range.from]!
  return { source: text.slice(start, lines.nexts[range.to - 1]), shift: utf8Length(text.slice(0, start)),
    leading: range.from === 0, kept: null, paths: null }
}

/** C2-N-087: one finding of an included file, or null where it is outside a section or reported already. */
function located(visit: Visit, node: IncludeNode, text: string, part: Linted, entry: Diagnostic, path: string,
  includedBy: NonNullable<Diagnostic['includedBy']>): Diagnostic | null {
  const startOffset = (entry.range?.startOffset ?? 0) + part.shift
  const kept = part.kept
  if (kept !== null) {
    const line = lineOfByte(text, startOffset)
    if (line <= kept.from || line > kept.to) return null
  }
  const file = node.file ?? ''
  const range = { startOffset, endOffset: (entry.range?.endOffset ?? 0) + part.shift }
  if (visit.seen.has(findingKey({ ...entry, range, file }))) return null
  // A finding of a section outside every selected block, such as one on the file as a whole, points at the include.
  const own = entry.path ?? ''
  const under = part.paths === null ? own : pathUnder(part.paths, own) ?? ''
  return { ...entry, path: `${path}${under}`, range, file, includedBy }
}

function keepLocated(visit: Visit, entry: Diagnostic | null, inclusion: string): void {
  if (entry === null || !reconciled(entry, visit.references, inclusion)) return
  visit.seen.add(findingKey(entry))
  visit.out.push(entry)
}

/** C2-N-086: whether an entry of the expanded parse stands in the part of its file that was linted. */
function inLintedPart(visit: Visit, entry: Diagnostic): boolean {
  if (entry.file === undefined || entry.range === undefined) return true
  let deepest: Visit['parts'][number] | undefined
  for (const at of visit.parts) {
    if (entry.path?.startsWith(at.path) === true && (deepest === undefined || at.path.length > deepest.path.length)) deepest = at
  }
  if (deepest === undefined) return true
  const { text, part } = deepest
  const start = entry.range.startOffset
  if (part.kept !== null) {
    const line = lineOfByte(text, start)
    return line > part.kept.from && line <= part.kept.to
  }
  return part.source === text || (start >= part.shift && start < part.shift + utf8Length(part.source))
}

/** C2-N-086, C2-N-087: lints the source of one expanded Carve include and keeps each distinct finding once. */
function lintInclude(visit: Visit, node: IncludeNode, path: string, includedBy: NonNullable<Diagnostic['includedBy']>): void {
  const text = node.file === undefined ? undefined : visit.texts.get(node.file)
  if (text === undefined) return
  if (node.options?.code !== undefined) {
    lintCodeChild(visit, node, text, path, includedBy)
    return
  }
  const part = lintedPart(node, text)
  visit.parts.push({ path: `${path}/children/`, text, part })
  for (const entry of visit.lintFile(part.source, part.leading)) {
    keepLocated(visit, located(visit, node, text, part, entry, path, includedBy), path)
  }
}

/** C2-N-086: a rule that reads the payload of a block also runs on the child of a code include, in its file. */
function lintCodeChild(visit: Visit, node: IncludeNode, text: string, path: string,
  includedBy: NonNullable<Diagnostic['includedBy']>): void {
  const whole: Linted = { source: text, shift: 0, leading: true, kept: null, paths: null }
  ;(node.children ?? []).forEach((child, index) => {
    for (const entry of visit.lintPayload(text, child, `/children/${index}`)) {
      keepLocated(visit, located(visit, node, text, whole, entry, path, includedBy), path)
    }
  })
}

interface FilePlace { file: string | undefined, chain: NonNullable<Diagnostic['includedBy']> }

function lintFiles(visit: Visit, document: DocumentNode): void {
  walkWithin<FilePlace>(document, { file: undefined, chain: [] }, (node, path, at) => {
    if (node.type !== 'include' || node.children === undefined) return at
    const chain = node.pos === undefined ? at.chain : [...at.chain, { ...(at.file === undefined ? {} : { file: at.file }),
      range: { startOffset: node.pos.startOffset, endOffset: node.pos.endOffset } }]
    if (node.options?.code !== undefined) visit.codePaths.push(`${path}/children/`)
    lintInclude(visit, node, path, chain)
    return { file: node.file, chain }
  })
}

/** C2-N-085: the findings in the included files of `source`, after an expansion with the caller's resolver. */
export function lintIncludes(source: string, value: unknown, root: LintResult, lintFile: (source: string, leading: boolean) => Diagnostic[],
  lintPayload: Visit['lintPayload'], expands = true): LintResult {
  const own = root.diagnostics
  const config = includeSettings(value, (reason) => new CarveOptionError('includes', reason))
  if (config === null) return root
  // A source without includes expands to its own tree: nothing is added, and only a reference finding can be dropped.
  if (!expands && !own.some((entry) => RECONCILED.has(entry.code))) return root
  const texts = new Map<string, string>()
  const expanded = parseWithDiagnostics(source, { includes: recording(config, texts) })
  const references = referenceFindings(expanded.tree)
  const duplicates = expanded.diagnostics.filter((entry) => entry.code === 'duplicate-snippet')
  for (const entry of duplicates) references.losing.add(`${entry.file ?? ''}\u0000${entry.range?.startOffset ?? -1}`)
  // A file included twice repeats its definitions at one offset: the winning one keeps its hint.
  for (const key of winningKeys(expanded.tree)) references.losing.delete(key)
  const visit: Visit = { texts, lintFile, lintPayload, references, seen: new Set(), out: [], codePaths: [],
    parts: [] }
  lintFiles(visit, expanded.tree)
  // The file lint pass selects source lines and sections. Keep only expansion findings that it cannot produce.
  const expansion = expanded.diagnostics.filter((entry) => entry.code.startsWith('include-') ||
    visit.codePaths.some((path) => entry.path?.startsWith(path) === true))
  // C2-T-031, C2-N-058, C2-N-090: a parse entry across files, such as a duplicate, is seen only in the expanded tree;
  // one a file pass found is not repeated.
  const found = new Set([...own, ...visit.out].map(findingKey))
  const crossFile = expanded.diagnostics.filter((entry) => entry.channel === 'parse' &&
    !found.has(findingKey(entry)) && !expansion.includes(entry) && inLintedPart(visit, entry))
  return {
    diagnostics: [...own.filter((entry) => reconciled(entry, references)), ...expansion, ...crossFile, ...visit.out],
    suppressedDiagnostics: expanded.suppressedDiagnostics,
  }
}
