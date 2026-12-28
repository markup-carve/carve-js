// The fix of `snippet-in-heading-id`: an id line above the heading, and the references of the document moved to it.
import { forEachSlot, type DocumentNode, type HeadingNode, type Node } from '../src/ast.ts'
import { plainText } from '../src/ast-text.ts'
import { parseWithLayoutForLint } from '../src/api.ts'
import { emptyMemo, readAttributeBlock } from '../src/attributes.ts'
import { resolveTree } from '../src/index.ts'
import { slugify } from '../src/slug.ts'
import { type Edit } from './fix-map.ts'
import { type Plan } from './fix-verify.ts'
import { firstHeadingSnippetUse } from './snippets.ts'
import { type LintOptions } from './types.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

function nodes(document: DocumentNode): Node[] {
  const found: Node[] = []
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    found.push(node)
    forEachSlot(node, (children) => { for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]!) },
      undefined, document.extensions)
  }
  return found
}

type Reference = Extract<Node, { type: 'xref' | 'link' | 'link_reference_definition' }>

function decoded(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

function referenceId(node: Node): string | undefined {
  if (node.type === 'xref') return node.namespace === 'heading' ? node.key : undefined
  if (node.type === 'link' || node.type === 'link_reference_definition') {
    // The id of a text fragment link such as `#id:~:text=x` ends at `:~:`, so `referenceEdit` refuses it.
    return node.href?.startsWith('#') ? decoded(node.href.slice(1).split(':~:')[0]!) : undefined
  }
  return undefined
}

function referencesById(all: readonly Node[]): Map<string, Reference[]> {
  const found = new Map<string, Reference[]>()
  for (const node of all) {
    const id = referenceId(node)
    if (id === undefined) continue
    const group = found.get(id)
    if (group === undefined) found.set(id, [node as Reference])
    else group.push(node as Reference)
  }
  return found
}

const RAW_ID = /(?<![\w-])id\s*=\s*["']?([^\s"'<>]+)/gi

/** The words of raw content, any of which may name an id that no edit moves; null where a character reference may hide one. */
function rawWords(all: readonly Node[]): Set<string> | null {
  const found = new Set<string>()
  for (const node of all) {
    if (node.type !== 'raw_block' && node.type !== 'raw_inline') continue
    if (/=\s*["']?\s*&|#[^\s"'<>]*&/.test(node.value)) return null
    for (const match of node.value.matchAll(/[^\s"'`<>=#()[\]{},;:&./?!\\]+/g)) found.add(decoded(match[0]))
  }
  return found
}

/** The literal fragment at the destination of a reference definition, after its label. */
function definitionFragmentIndex(part: string, old: string): number {
  const marker = part.indexOf(']:')
  if (marker < 0) return -1
  let index = marker + 2
  while (part[index] === ' ' || part[index] === '\t') index++
  if (part[index] === '<') index++
  if (!part.startsWith(old, index) || !['', ' ', '\t', '\n', '\r', '>'].includes(part[index + old.length] ?? '')) return -1
  return index
}

function referenceEdit(bytes: Uint8Array, node: Reference, oldId: string, id: string): Edit | null {
  if (node.pos === undefined) return null
  const old = `#${oldId}`
  const { startOffset: start, endOffset: end } = node.pos
  const part = decoder.decode(bytes.subarray(start, end))
  const needle = node.type === 'xref' ? `</${old}>` : node.type === 'link' ? `](${old}` : old
  const index = node.type === 'link_reference_definition' ? definitionFragmentIndex(part, old) : part.indexOf(needle)
  if (index < 0 || part.indexOf(needle, index + needle.length) >= 0) return null
  if (node.type === 'link' && ![')', ' ', '\t'].includes(part[index + needle.length] ?? '')) return null
  const prefix = index + (node.type === 'link_reference_definition' ? 0 : 2)
  const at = start + encoder.encode(part.slice(0, prefix)).length
  return { start: at, end: at + encoder.encode(old).length, text: `#${id}` }
}

function referenceEdits(bytes: Uint8Array, all: readonly Reference[], oldId: string, id: string): Edit[] | null {
  const edits: Edit[] = []
  for (const node of all) {
    if (node.type === 'link' && node.refForm !== undefined) continue
    const edit = referenceEdit(bytes, node, oldId, id)
    if (edit === null) return null
    edits.push(edit)
  }
  return edits
}

/** The attribute block that gives `id`: the `#` form takes ASCII names only. */
function idBlock(id: string): string | null {
  for (const block of [`{#${id}}`, `{id="${id}"}`]) {
    if (readAttributeBlock(block, 0, block.length, emptyMemo(), null) === block.length) return block
  }
  return null
}

/** The id line goes at the heading marker, and the marker moves to the next line behind the same containers. */
function insertion(bytes: Uint8Array, heading: HeadingNode, id: string): Edit | null {
  const first = heading.children.find((child) => child.pos !== undefined)?.pos
  if (first === undefined) return null
  let lineStart = first.startOffset
  while (lineStart > 0 && bytes[lineStart - 1] !== 0x0a) lineStart--
  const before = decoder.decode(bytes.subarray(lineStart, first.startOffset))
  const marker = /(?:={1,6}|#{1,6})[ \t]+$/.exec(before)
  if (marker === null) return null
  const lead = before.slice(0, marker.index)
  const at = lineStart + encoder.encode(lead).length
  const eol = bytes[lineStart - 2] === 0x0d ? '\r\n' : '\n'
  return { start: at, end: at, text: `${idBlock(id)!}${eol}${lead.replace(/[^>\s]/g, ' ')}` }
}

interface Ids {
  /** The generated id of each heading, by the byte offset where it starts. */
  generated: Map<number, string>
  taken: Set<string>
  /** Generated ids without their last number: such an id may be the `-2` of a repeated one and shift with it. */
  stems: Set<string>
}

const stem = (id: string): string | undefined => /^(.+)-\d+$/.exec(id)?.[1]

function resolvedIds(rendered: readonly Node[]): Ids {
  const ids: Ids = { generated: new Map(), taken: new Set(), stems: new Set() }
  for (const node of rendered) {
    if (node.attrs?.id !== undefined) ids.taken.add(node.attrs.id)
    if (node.type === 'raw_block' || node.type === 'raw_inline') {
      for (const match of node.value.matchAll(RAW_ID)) ids.taken.add(match[1]!)
    }
    if (node.type !== 'heading' || node.generatedId === undefined) continue
    ids.taken.add(node.generatedId)
    const base = stem(node.generatedId)
    if (base !== undefined) ids.stems.add(base)
    if (node.pos !== undefined) ids.generated.set(node.pos.startOffset, node.generatedId)
  }
  return ids
}

interface Context {
  bytes: Uint8Array
  mode: Exclude<LintOptions['headingIds'], undefined>
  references: ReadonlyMap<string, Reference[]>
  raw: ReadonlySet<string>
  ids: Ids
}

/** The id for the heading, or null where it has none, is taken, or would shift the id of another heading. */
function newId(node: HeadingNode, oldId: string, { ids, mode }: Context): string | null {
  const text = plainText(node.children).trim()
  if (!/[\p{L}\p{N}]/u.test(text)) return null
  const base = stem(oldId)
  if (ids.stems.has(oldId) || (base !== undefined && ids.taken.has(base))) return null
  const id = slugify(text, mode)
  if (ids.taken.has(id) && id !== oldId) return null
  return idBlock(id) === null ? null : id
}

function headingPlan(node: HeadingNode, context: Context): { offset: number, plan: Plan } | null {
  if (node.attrs?.id !== undefined || node.pos === undefined) return null
  const use = firstHeadingSnippetUse(node)
  const oldId = context.ids.generated.get(node.pos.startOffset)
  if (use?.pos === undefined || oldId === undefined || context.raw.has(oldId)) return null
  const id = newId(node, oldId, context)
  if (id === null) return null
  const line = insertion(context.bytes, node, id)
  const references = referenceEdits(context.bytes, context.references.get(oldId) ?? [], oldId, id)
  if (line === null || references === null) return null
  context.ids.taken.add(id)
  return { offset: use.pos.startOffset, plan: { edits: [line, ...references], at: line.start, node: 'heading', starts: false } }
}

/**
 * The fixes of the headings of a source, by the byte offset of the snippet use that their findings report. Without
 * `lintSettings` the mode of the ids is unknown, so a reference to an id that the default mode does not give stops them.
 */
export function planHeadingIds(bytes: Uint8Array, lintSettings: LintOptions | undefined): Map<number, Plan> {
  const plans = new Map<number, Plan>()
  const settings = lintSettings ?? {}
  if (settings.headingIds === 'off') return plans
  const mode = settings.headingIds ?? 'keep-case'
  const options = { headingIds: mode, ...settings.extensions === undefined ? {} : { extensions: settings.extensions } }
  const { tree: document } = parseWithLayoutForLint(decoder.decode(bytes), options)
  const authored = nodes(document)
  const raw = rawWords(authored)
  // The headings of an included file take ids too, and this pass does not read them.
  if (raw === null || authored.some((node) => node.type === 'include')) return plans
  const context: Context = { bytes, mode, references: referencesById(authored), raw,
    ids: resolvedIds(nodes(resolveTree(document, options).document)) }
  if (lintSettings === undefined && [...context.references.keys()].some((id) => !context.ids.taken.has(id))) return plans
  for (const node of authored) {
    if (node.type !== 'heading') continue
    const found = headingPlan(node, context)
    if (found !== null) plans.set(found.offset, found.plan)
  }
  return plans
}
