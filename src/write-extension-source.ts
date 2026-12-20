import { CODE_FENCE_MARK, CODE_MIN, COLON_MARK, DIV_FENCE, DIV_MIN } from './write-tables.ts'
import { type BlockExtensionNode, captionedFence, captionOf, childNodes,
  type DocumentNode, type Inline, type InlineExtensionNode, type Node, type TextNode } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import { isClaimableName } from './ast-validate.ts'
import { readCore, readCoreWithLayout } from './core-read.ts'
import { buildSource } from './ast-blocks.ts'
import { readOpenerInfo } from './opener.ts'
import { NO_SCOPE, scopeOfText, type SourceScope } from './source-scope.ts'
import { quoted } from './write-attributes.ts'
import { pairEscapes } from './write-pairs.ts'
import { BEFORE_ATTRS } from './write-lint-patterns.ts'
import { isAttributeLine } from './lines.ts'
import { longestBareRun } from './write-fences.ts'
import { writeTree, writeWithLinkKeys, writerHasLoss } from './write.ts'
import type { ExtensionSource } from './extensions/types.ts'

function sourceLines(body: string): string[] {
  const lines = body.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function sourceFence(lines: readonly string[], div: boolean): string {
  const mark = div ? COLON_MARK : CODE_FENCE_MARK
  const minimum = div ? DIV_MIN : CODE_MIN
  return mark.repeat(Math.max(minimum, longestBareRun(lines, mark.charCodeAt(0)) + 1))
}

/** Whether an opener reads the whole of `title` between its quotes. */
function standsInQuotes(title: string): boolean {
  const opener = `${DIV_FENCE} "${title}"`
  return readOpenerInfo(opener, DIV_MIN).titleEnd === opener.length - 1
}

/** Traversal and emission must agree on whether to use the source or visit the fallback. */
export function canSpellSource(source: ExtensionSource, direct: boolean): boolean {
  if (source.form === 'inline' || !isClaimableName(source.form, source.name,
    source.title !== undefined || source.groupLabel !== undefined)) return false
  if (source.form !== 'div' || source.title === undefined) return true
  // In direct mode use the fallback if the title needs a quote trial.
  return direct ? !source.title.includes('"') && !source.title.endsWith('\\') : standsInQuotes(source.title)
}

// A claimed fence stores the decoded title and emits it directly. Use the
// same positioned text requests as an ordinary code title before quoting.
function fenceTitle(value: string): string {
  const ordinary = quoted(value)
  if (ordinary.length !== value.length + 2) return ordinary
  const text: TextNode = { type: 'text', value }
  const pairs = pairEscapes([{ type: 'code_block', value: '', title: [text] }], new Map())
  const starts = new Set(pairs.get(text))
  for (const match of value.matchAll(BEFORE_ATTRS)) {
    const block = match.indices?.groups?.blk
    if (block && isAttributeLine(value, block[0], block[1])) starts.add(block[0] - 1)
  }
  if (starts.size === 0) return ordinary
  let out = '"'
  for (let i = 0; i < value.length; i++) out += (starts.has(i) ? '\\' : '') + value[i]
  return out + '"'
}

/** C2-X-027: the block source form of `source` without attributes, or null where it has none. */
export function sourceSpelling(source: ExtensionSource, direct = false): string | null {
  if (!canSpellSource(source, direct)) return null
  if (source.form === 'leaf') return `::${source.name}[${source.body}]\n`
  const lines = sourceLines(source.body)
  // The writer gives an empty div a blank line.
  if (source.form === 'div' && lines.length === 0) lines.push('')
  const run = sourceFence(lines, source.form === 'div')
  // C2-B-120: the title of a div is inline content, recorded as it stands between the quotes; a fence title is text.
  const title = source.title === undefined ? '' : ` ${source.form === 'div' ? `"${source.title}"` : fenceTitle(source.title)}`
  const label = source.groupLabel === undefined ? '' : ` [${source.groupLabel}]`
  const opener = source.form === 'div' ? `${run} ${source.name}${title}${label}` : `${run}${source.name}${title}${label}`
  return [opener, ...lines, run].join('\n') + '\n'
}

/** The tree of `text`, a part of a document that defines `scope`. */
function readInScope(text: string, scope: SourceScope): DocumentNode {
  const read = scopeOfText(text, scope)
  return read === NO_SCOPE ? readCore(text, false)
    : buildSource(text, false, read.abbreviations, null, false, read.linkKeys).document
}

function isCanonicalText(text: string, scope: SourceScope): boolean {
  const read = scopeOfText(text, scope)
  try {
    return read === NO_SCOPE ? canonicalCoreText(text)
      : writeWithLinkKeys(readInScope(text, read), read.linkKeys, read.abbreviations) === text
  } catch { return false }
}

function canonicalCoreText(text: string): boolean {
  const parsed = readCoreWithLayout(text)
  const written = writeTree(parsed.tree, { layout: parsed.layout }, true, text)
  return !writerHasLoss(written.diagnostics) && written.source === text
}

/** Words that no inline construct reads, so their spelling is canonical. */
const PLAIN_TITLE = /^[\p{L}\p{N}]+[,.:?!]?(?: [\p{L}\p{N}]+[,.:?!]?)*$/u

/** C2-X-026: whether the writer gives the title and the content of `source` back unchanged. The content of a fence is its text. */
function isCanonical(source: ExtensionSource, scope: SourceScope): boolean {
  if (source.form === 'fence') return true
  const plainTitle = source.title === undefined || PLAIN_TITLE.test(source.title)
  if (plainTitle && source.form === 'div' && isCanonicalText(source.body, scope)) return true
  // A line that is a definition in a document is text in a div.
  const spelling = sourceSpelling(source)
  if (spelling !== null && isCanonicalText(spelling, scope)) return true
  // The run of a source form can be longer than the one the writer gives, so a title is checked on its own.
  return !plainTitle && isCanonicalText(source.body, scope) &&
    isCanonicalText(`::: ${source.name} "${source.title}"\n\n:::\n`, scope)
}

/** C2-X-023: a core readback of the source form is allowed only for its canonical content. */
export function sourceCoreEquivalent(expected: Node, actual: Node | undefined, scope: SourceScope = NO_SCOPE): boolean {
  if (actual === undefined) return false
  if (expected.type === 'inline_extension') return inlineSourceEquivalent(expected, actual, scope)
  if (expected.type !== 'block_extension') return false
  const core = coreBlock(expected, scope)
  return core !== undefined && sameCoreNode(core, actual, expected.source!.name) && sameCaption(core, actual)
}

/** The last values read from source texts: a readback asks for one text many times. */
class Recent<T> {
  private readonly known = new Map<string, { scope: SourceScope, value: T }>()

  read(text: string, scope: SourceScope, make: (read: SourceScope) => T): T {
    const read = scopeOfText(text, scope)
    const entry = this.known.get(text)
    if (entry?.scope.abbreviations === read.abbreviations && entry.scope.linkKeys === read.linkKeys) return entry.value
    const value = make(read)
    if (this.known.size === 64) this.known.delete(this.known.keys().next().value!)
    this.known.set(text, { scope: read, value })
    return value
  }
}

const BLOCKS = new Recent<Node | undefined>()

/** The core node that the block source form of `node` reads back as, with its attributes, if its content is canonical. */
function coreBlock(node: BlockExtensionNode, scope: SourceScope): Node | undefined {
  const source = node.source
  const spelling = source === undefined ? null : sourceSpelling(source)
  if (source === undefined || spelling === null) return undefined
  const core = BLOCKS.read(spelling, scope, (read) => {
    if (!isCanonical(source, read)) return undefined
    const [first, ...rest] = readInScope(spelling, read).children
    return rest.length === 0 ? first : undefined
  })
  if (core === undefined) return undefined
  const attrs = core.type === 'div' ? { ...node.attrs, classes: [source.name, ...node.attrs?.classes ?? []] } : node.attrs
  const caption = captionedFence(node)?.caption
  return { ...core, ...(attrs === undefined ? {} : { attrs }), ...(caption === undefined ? {} : { caption }) } as Node
}

function inlineSourceEquivalent(expected: InlineExtensionNode, actual: Node, scope: SourceScope): boolean {
  const core = coreInline(expected, scope)
  return core !== undefined && treesEqual(core, actual)
}

/** The inline source form reads back as the core inline extension of that name, with the attributes and the body. */
function coreInline(node: InlineExtensionNode, scope: SourceScope): InlineExtensionNode | undefined {
  const source = node.source
  if (source?.form !== 'inline') return undefined
  const children = bodyInlines(source.body, scope)
  if (children === undefined) return undefined
  return { type: 'inline_extension', name: source.name, children, ...(node.attrs === undefined ? {} : { attrs: node.attrs }) }
}

/** `tree` with each extension that has a source form replaced by its core readback, if there is one. */
export function withCoreSources(tree: Node, scope: SourceScope): Node | undefined {
  let changed = false
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk)
    if (value === null || typeof value !== 'object') return value
    const node = value as Node
    const core = node.type === 'inline_extension' ? coreInline(node, scope)
      : node.type === 'block_extension' ? coreBlock(node, scope) : undefined
    if (core !== undefined) { changed = true; return core }
    return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, walk(field)]))
  }
  const result = walk(tree) as Node
  return changed ? result : undefined
}

const BODIES = new Recent<Inline[] | undefined>()

function bodyInlines(body: string, scope: SourceScope): Inline[] | undefined {
  return BODIES.read(body, scope, (read) => {
    try {
      const blocks = readInScope(body, read).children
      const [first] = blocks
      return blocks.length === 0 ? [] : blocks.length === 1 && first?.type === 'paragraph' ? first.children : undefined
    } catch { return undefined }
  })
}

function sameCoreNode(core: Node, actual: Node, name: string): boolean {
  if (core.type !== actual.type) return false
  if (core.type === 'code_block') return actual.type === 'code_block' && actual.syntax === name && actual.value === core.value
  if (actual.type === 'leaf_extension' ? actual.name !== name
    : actual.type !== 'div' || actual.attrs?.classes?.includes(name) !== true) return false
  const children = childNodes(core)
  const others = childNodes(actual)
  return children.length === others.length && children.every((child, at) => treesEqual(child, others[at]!))
}

function sameCaption(core: Node, actual: Node): boolean {
  const caption = captionOf(core)
  const read = captionOf(actual)
  return caption === undefined || read === undefined ? caption === read : treesEqual(caption, read)
}

export function canonicalExtensionBody(node: BlockExtensionNode, scope: SourceScope): boolean {
  return node.source !== undefined && isCanonical(node.source, scope)
}
