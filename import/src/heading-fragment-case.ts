import { renderTree, resolveTree, type DocumentNode } from '../../src/index.ts'
import { plainText } from '../../src/ast-text.ts'
import { slugify } from '../../src/slug.ts'
import type { Inline } from '../../src/ast.ts'
import { type FragmentMatch, fragmentTarget, type FragmentTargets, headingAnchors, singleHeadingAnchor } from './heading-anchors.ts'
import type { ImportDiagnostic } from './kit.ts'
import { rawHtmlElements } from './raw-html-elements.ts'

const SKIPPED = new Set(['pos', 'segments', 'attrs', 'data', 'metadata'])
const SIMPLE_TYPES = new Set(['document', 'heading', 'paragraph', 'text', 'link'])

function walk(root: unknown, visit: (node: Record<string, unknown>, path: string) => void): void {
  const pending: { value: unknown, path: string }[] = [{ value: root, path: '' }]
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { value, path } = next
    if (Array.isArray(value)) {
      for (let at = value.length - 1; at >= 0; at--) pending.push({ value: value[at], path: `${path}/${at}` })
    } else if (value !== null && typeof value === 'object') {
      const node = value as Record<string, unknown>
      visit(node, path)
      for (const [key, child] of Object.entries(node)) if (!SKIPPED.has(key)) pending.push({ value: child, path: `${path}/${key}` })
    }
  }
}

/** The ids a link fragment may name in raw or rendered HTML. */
export function rawIds(value: string, ids: Set<string>): void {
  for (const element of rawHtmlElements(value)) {
    for (const attr of element.attrs) if (attr.name === 'id' || (attr.name === 'name' && element.tagName === 'a')) ids.add(attr.value)
  }
}

function addHeading(node: Record<string, unknown>, mode: Parameters<typeof slugify>[1],
  aliases: Map<string, string | null>, ids: Set<string>): void {
  if (node['type'] !== 'heading') return
  const authored = (node['attrs'] as { id?: string } | undefined)?.id
  const generated = node['generatedId']
  const id = authored ?? (typeof generated === 'string' ? generated : undefined)
  if (!id) return
  ids.add(id)
  const text = node['children'] as Parameters<typeof plainText>[0]
  if (authored === undefined && id !== slugify(plainText(text), mode)) return
  const key = id.toLowerCase()
  aliases.set(key, aliases.has(key) && aliases.get(key) !== id ? null : id)
}

interface LinkSite { node: Record<string, unknown>, path: string }

/** The field of a link, an image or a link definition that holds a local destination. */
function localField(node: Record<string, unknown>): 'href' | 'src' | undefined {
  const type = node['type']
  if (type !== 'link' && type !== 'link_reference_definition' && !(type === 'image' && node['key'] !== undefined)) return undefined
  const field = type === 'image' ? 'src' : 'href'
  return String(node[field] ?? '').startsWith('#') ? field : undefined
}

/** Collect links and determine whether the common single-heading shortcut is safe. */
function sites(document: DocumentNode): { links: LinkSite[], heading: Record<string, unknown> | undefined, complex: boolean } {
  let heading: Record<string, unknown> | undefined
  let complex = false
  const links: LinkSite[] = []
  walk(document, (node, path) => {
    if (localField(node) !== undefined) links.push({ node, path })
    if (typeof node['type'] === 'string' && !SIMPLE_TYPES.has(node['type'])
      || (node['attrs'] as { id?: string } | undefined)?.id) complex = true
    if (node['type'] === 'heading') {
      if (heading !== undefined) complex = true
      else heading = node
    }
  })
  return { links, heading, complex }
}

function singleHeadingTarget(heading?: Record<string, unknown>): FragmentTargets {
  const aliases = new Map<string, string | null>()
  const ids = new Set<string>()
  let anchors = new Map<string, string>()
  if (heading !== undefined) {
    const text = heading['children'] as Inline[]
    const id = slugify(plainText(text), 'keep-case')
    if (id) { aliases.set(id.toLowerCase(), id); ids.add(id); anchors = singleHeadingAnchor(text, id) }
  }
  return { authored: new Set(), aliases, anchors, ids }
}

/** The targets of an imported document, whose HTML ids `ids` the caller may have at hand. */
export function headingTargets(document: DocumentNode, known?: ReadonlySet<string>): FragmentTargets {
  const aliases = new Map<string, string | null>()
  const authored = new Set<string>()
  const ids = new Set(known)
  const resolved = resolveTree(document, { rawHtml: true })
  walk(resolved.document, (node) => {
    const attrs = node['attrs'] as { id?: string } | undefined
    if (attrs?.id) authored.add(attrs.id)
    if ((node['type'] === 'raw_inline' || node['type'] === 'raw_block') && node['format'] === 'html') {
      rawIds(String(node['value'] ?? ''), authored)
    }
    addHeading(node, resolved.settings.headingIds, aliases, ids)
  })
  const anchors = headingAnchors(resolved)
  if (known === undefined) {
    try { rawIds(renderTree(resolved), ids) } catch { aliases.clear(); anchors.clear() }
  }
  // Markup of an earlier node can hide an id that a node of raw HTML holds on its own.
  for (const id of authored) if (!ids.has(id)) authored.delete(id)
  return { authored, aliases, anchors, ids }
}

function encodeFragment(fragment: string): string {
  return Array.from(fragment, (char) => {
    const point = char.codePointAt(0)!
    return point > 0x7e && !/[\p{White_Space}\p{Cc}]/u.test(char) ? char : encodeURIComponent(char)
  }).join('')
}

/** The percent-decoded fragment, or undefined where the escapes are no UTF-8. */
function decoded(href: string): string | undefined {
  try { return decodeURIComponent(href.slice(1)) } catch { return undefined }
}

/** The id that a local destination takes, where it is another one. */
function headingFor(href: string, targets: FragmentTargets): FragmentMatch | undefined {
  const fragment = href.length < 2 ? undefined : decoded(href)
  const target = fragment === undefined ? undefined : fragmentTarget(fragment, targets)
  return target?.id === fragment ? undefined : target
}

/** A link, image or definition with its local destination; a use counts only where it has the one of its definition. */
interface Destination { field: 'href' | 'src', href: string, use: boolean }

function destination(node: Record<string, unknown>, definitions: Map<unknown, unknown>): Destination | undefined {
  if (node['targetKind'] !== undefined && node['targetKind'] !== 'url') return undefined
  const field = localField(node)
  const href = field === undefined ? undefined : node[field]
  if (field === undefined || typeof href !== 'string') return undefined
  const use = node['type'] !== 'link_reference_definition' && node['key'] !== undefined
  return use && definitions.get(node['key']) !== href ? undefined : { field, href, use }
}

/** The single-file fixup: a local fragment takes the id of the heading it names on GitHub (carve#8811). */
export function rewriteHeadingFragmentCase(document: DocumentNode): ImportDiagnostic[] {
  const found = sites(document)
  if (found.links.length === 0) return []
  const targets = found.complex ? headingTargets(document) : singleHeadingTarget(found.heading)
  const diagnostics: ImportDiagnostic[] = []
  const definitions = new Map(found.links.filter(({ node }) => node['type'] === 'link_reference_definition')
    .map(({ node }) => [node['key'], node['href']]))
  for (const { node, path } of found.links) {
    const site = destination(node, definitions)
    const target = site === undefined ? undefined : headingFor(site.href, targets)
    if (site === undefined || target === undefined) continue
    const to = encodeFragment(target.id)
    node[site.field] = `#${to}`
    // A reference use follows its definition, which reports the destination.
    if (site.use) continue
    const from = site.href.slice(1).replace(/(?:%[89A-Fa-f][0-9A-Fa-f])+/gu, (run) => {
      try { return decodeURIComponent(run) } catch { return run }
    })
    diagnostics.push({ code: 'link-fragment-case-rewritten', severity: 'hint', channel: 'parse', path,
      message: `Rewrote link fragment #${from} to #${to}, ${target.reason}.` })
  }
  return diagnostics
}
