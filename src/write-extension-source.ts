import { CODE_FENCE_MARK, CODE_MIN, COLON_MARK, DIV_FENCE, DIV_MIN } from './write-tables.ts'
import { type Attrs, type BlockExtensionNode, captionedFence, captionOf, childNodes,
  type DocumentNode, type Inline, type InlineExtensionNode, isQualifiedExtension, type Node } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import { isClaimableName } from './ast-validate.ts'
import { readCore, readCoreWithLayout } from './core-read.ts'
import { buildSource } from './ast-blocks.ts'
import { remainingAttrs } from './extensions/claims.ts'
import { readOpenerInfo } from './opener.ts'
import { NO_SCOPE, scopeOfText, type SourceScope } from './source-scope.ts'
import { quoted } from './write-attributes.ts'
import { longestBareRun } from './write-fences.ts'
import { writeTree, writeWithLinkKeys, writerHasLoss } from './write.ts'
import type { ExtensionSource } from './extensions/types.ts'
import type { Writer } from './write-state.ts'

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

/** C2-X-027: the block source form of `source` without attributes, or null where it has none. */
export function sourceSpelling(source: ExtensionSource, direct = false, fenceTitle?: string): string | null {
  if (!canSpellSource(source, direct)) return null
  if (source.form === 'leaf') return `::${source.name}[${source.body}]\n`
  const lines = sourceLines(source.body)
  // The writer gives an empty div a blank line.
  if (source.form === 'div' && lines.length === 0) lines.push('')
  const run = sourceFence(lines, source.form === 'div')
  // C2-B-120: the title of a div is inline content, recorded as it stands between the quotes; a fence title is text.
  const title = source.title === undefined ? '' : ` ${source.form === 'div' ? `"${source.title}"` : fenceTitle ?? quoted(source.title)}`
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
  // C2-X-026: a body is recorded from the tree, so a reference label counts as the tree spells it, not as it was typed.
  const nodes = parsed.layout.nodes.map(({ rawRef: _rawRef, ...entry }) => entry)
  const written = writeTree(parsed.tree, { layout: { ...parsed.layout, nodes } }, true, text)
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

/** C2-X-049: only a writer with the matcher of the extension `node` can test its source by the transform. */
export function ownsExtension(w: Pick<Writer, 'extensions'>, node: BlockExtensionNode | InlineExtensionNode): boolean {
  return w.extensions.some((extension) => extension.name === node.name && extension.matcher !== undefined)
}

/** Whether the read core node has the common fields of `expected`; the first class of a div is its name. */
function sameHostFields(expected: Node, actual: Node): boolean {
  const host = (node: Node, attrs: Attrs | undefined): Node => ({ type: 'span', children: [],
    ...(attrs === undefined ? {} : { attrs }), ...hostFields(node) })
  const attrs = actual.type === 'div' && actual.attrs !== undefined ? remainingAttrs(actual.attrs) : actual.attrs
  return treesEqual(host(expected, expected.attrs), host(actual, attrs))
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

const INLINE_FORMS = new Recent<boolean>()

/** C2-X-023: whether the inline source `form` reads as one core extension whose content the writer gives back unchanged. */
export function isCanonicalInline(form: string, scope: SourceScope): boolean {
  return INLINE_FORMS.read(form, scope, (read) => {
    try {
      return soleExtension(readInScope(form, read)) !== undefined && isCanonicalText(`${form}\n`, read)
    } catch { return false }
  })
}

/** Whether `actual` is what the source form of `expected` reads back as, with every field of `expected`. */
export function sourceCoreEquivalent(expected: Node, actual: Node, scope: SourceScope = NO_SCOPE): boolean {
  return coreOfSource(expected, actual, scope) !== undefined && sameHostFields(expected, actual)
}

/**
 * C2-X-023: the core node that the source form of `expected` stands for, where `actual` has its form, name and content.
 * The other fields may differ: one that source cannot spell is lost alone (C2-W-117).
 */
export function coreOfSource(expected: Node, actual: Node | undefined, scope: SourceScope): Node | undefined {
  if (actual === undefined || !isQualifiedExtension(expected)) return undefined
  const core = coreReadback(expected, scope)
  if (core === undefined || !sameCoreNode(core, actual, expected.source!.name) || !sameCaption(core, actual)) return undefined
  return core
}

const BLOCKS = new Recent<Node | undefined>()

/** The core node that the block source form of `node` reads back as, with its attributes, if its content is canonical. */
function coreBlock(node: BlockExtensionNode, scope: SourceScope): Node | undefined {
  const source = node.source
  const spelling = source === undefined ? null : sourceSpelling(source)
  // Bodies with and without a last line feed have one spelling, so only the read one may ask for it.
  if (source === undefined || spelling === null || !endsItsLines(source)) return undefined
  const core = BLOCKS.read(spelling, scope, (read) => {
    if (!isCanonical(source, read)) return undefined
    const [first, ...rest] = readInScope(spelling, read).children
    return rest.length === 0 ? first : undefined
  })
  if (core === undefined || !holdsOpener(core, source)) return undefined
  const attrs = core.type === 'div' ? { ...node.attrs, classes: [source.name, ...node.attrs?.classes ?? []] } : node.attrs
  const caption = captionedFence(node)?.caption
  return { ...core, ...(attrs === undefined ? {} : { attrs }), ...hostFields(node), ...(caption === undefined ? {} : { caption }) } as Node
}

/** Whether the body of `source` ends as the content of a div or a fence does. */
function endsItsLines({ form, body }: ExtensionSource): boolean {
  return form === 'leaf' || body === '' || body.endsWith('\n')
}

/** Whether the read `core` has the fields of `source`: a title or label with a line feed, for one, ends the opener. */
function holdsOpener(core: Node, source: ExtensionSource): boolean {
  if (core.type === 'div') return (core.title === undefined) === (source.title === undefined) && core.groupLabel === source.groupLabel
  if (core.type !== 'code_block') return source.form !== 'fence' && source.title === undefined && source.groupLabel === undefined
  const title = core.title?.map((node) => node.type === 'text' ? node.value : '').join('')
  return core.syntax === source.name && core.value === source.body && title === source.title && core.groupLabel === source.groupLabel
}

/** What a reader without the extension reads for the source form of `node`. */
export function coreReadback(node: BlockExtensionNode | InlineExtensionNode, scope: SourceScope): Node | undefined {
  return node.type === 'inline_extension' ? coreInline(node, scope) : coreBlock(node, scope)
}

/** The common fields of `node` beside its attributes, which it has in common with a core node. */
function hostFields(node: Node): Pick<Node, 'lang' | 'dir' | 'metadata' | 'data'> {
  return { ...(node.lang === undefined ? {} : { lang: node.lang }), ...(node.dir === undefined ? {} : { dir: node.dir }),
    ...(node.metadata === undefined ? {} : { metadata: node.metadata }), ...(node.data === undefined ? {} : { data: node.data }) }
}

/** The inline source form reads back as the core inline extension of that name, with the attributes and the body. */
function coreInline(node: InlineExtensionNode, scope: SourceScope): InlineExtensionNode | undefined {
  const source = node.source
  if (source?.form !== 'inline') return undefined
  const children = formInlines(`:${source.name}[${source.body}]`, scope)
  if (children === undefined) return undefined
  return { type: 'inline_extension', name: source.name, children, ...(node.attrs === undefined ? {} : { attrs: node.attrs }),
    ...hostFields(node) }
}

/** `tree` with each extension that has a source form replaced by its core readback, if there is one. */
export function withCoreSources(tree: Node, scope: SourceScope): Node | undefined {
  // Only the lists and records around a replaced node are copied.
  const walk = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) {
      const items = value.map(walk)
      return items.some((item, at) => item !== value[at]) ? items : value
    }
    const node = value as Node
    const core = node.type === 'inline_extension' || node.type === 'block_extension' ? coreReadback(node, scope) : undefined
    if (core !== undefined) return core
    const fields = Object.entries(value)
    const read = fields.map(([, field]) => walk(field))
    return read.some((field, at) => field !== fields[at]?.[1])
      ? Object.fromEntries(fields.map(([key], at) => [key, read[at]])) : value
  }
  const result = walk(tree) as Node
  return result === tree ? undefined : result
}

const FORMS = new Recent<Inline[] | undefined>()

/** The content of the core inline extension `form`. The body on its own would lose a space at either end. */
function formInlines(form: string, scope: SourceScope): Inline[] | undefined {
  return FORMS.read(form, scope, (read) => {
    try {
      return soleExtension(readInScope(form, read))?.children
    } catch { return undefined }
  })
}

/** The one inline extension that `document` holds, if it holds nothing else. */
function soleExtension({ children: [first, ...rest] }: DocumentNode): InlineExtensionNode | undefined {
  if (rest.length > 0 || first?.type !== 'paragraph' || first.children.length !== 1) return undefined
  const [node] = first.children
  return node?.type === 'inline_extension' ? node : undefined
}

function sameCoreNode(core: Node, actual: Node, name: string): boolean {
  if (core.type !== actual.type) return false
  if (core.type === 'code_block') return actual.type === 'code_block' && actual.syntax === name && actual.value === core.value
  if (actual.type === 'leaf_extension' || actual.type === 'inline_extension' ? actual.name !== name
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
