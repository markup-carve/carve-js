import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { renderTree, resolveTree, type DocumentNode } from '../../src/index.ts'
import { plainText } from '../../src/ast-text.ts'
import { slugify } from '../../src/slug.ts'
import type { ImportDiagnostic } from './kit.ts'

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

function rawIds(value: string, ids: Set<string>): void {
  const pending: Html.ParentNode[] = [parseFragment(value)]
  for (let node = pending.pop(); node; node = pending.pop()) {
    for (const child of node.childNodes) {
      if (!('tagName' in child)) continue
      for (const attr of child.attrs) if (attr.name === 'id' || (attr.name === 'name' && child.tagName === 'a')) ids.add(attr.value)
      pending.push(child)
    }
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

/** Collect links and determine whether the common single-heading shortcut is safe. */
function sites(document: DocumentNode): { links: LinkSite[], heading: Record<string, unknown> | undefined, complex: boolean } {
  let heading: Record<string, unknown> | undefined
  let complex = false
  const links: LinkSite[] = []
  walk(document, (node, path) => {
    if (node['type'] === 'link' && String(node['href'] ?? '').startsWith('#')) links.push({ node, path })
    if (typeof node['type'] === 'string' && !SIMPLE_TYPES.has(node['type'])
      || (node['attrs'] as { id?: string } | undefined)?.id) complex = true
    if (node['type'] === 'heading') {
      if (heading !== undefined) complex = true
      else heading = node
    }
  })
  return { links, heading, complex }
}

function singleHeadingTarget(heading?: Record<string, unknown>): { aliases: Map<string, string | null>, ids: Set<string> } {
  const aliases = new Map<string, string | null>()
  const ids = new Set<string>()
  if (heading !== undefined) {
    const text = heading['children'] as Parameters<typeof plainText>[0]
    const id = slugify(plainText(text), 'keep-case')
    if (id) { aliases.set(id.toLowerCase(), id); ids.add(id) }
  }
  return { aliases, ids }
}

function headingTargets(document: DocumentNode): { aliases: Map<string, string | null>, ids: Set<string> } {
  const aliases = new Map<string, string | null>()
  const ids = new Set<string>()
  const resolved = resolveTree(document)
  walk(resolved.document, (node) => {
    const attrs = node['attrs'] as { id?: string } | undefined
    if (attrs?.id) ids.add(attrs.id)
    if ((node['type'] === 'raw_inline' || node['type'] === 'raw_block') && node['format'] === 'html') {
      rawIds(String(node['value'] ?? ''), ids)
    }
    addHeading(node, resolved.settings.headingIds, aliases, ids)
  })
  try { rawIds(renderTree(resolved), ids) } catch { aliases.clear() }
  return { aliases, ids }
}

function encodeFragment(fragment: string): string {
  return Array.from(fragment, (char) => {
    const point = char.codePointAt(0)!
    return point > 0x7e && !/[\p{White_Space}\p{Cc}]/u.test(char) ? char : encodeURIComponent(char)
  }).join('')
}

/** The 0.1 single-file fixup: only a unique, case-only heading match can change a local fragment. */
export function rewriteHeadingFragmentCase(document: DocumentNode): ImportDiagnostic[] {
  const found = sites(document)
  if (found.links.length === 0) return []
  const { aliases, ids } = found.complex ? headingTargets(document) : singleHeadingTarget(found.heading)
  const diagnostics: ImportDiagnostic[] = []
  for (const { node, path } of found.links) {
    if (node['type'] !== 'link' || node['key'] !== undefined || node['targetKind'] !== undefined && node['targetKind'] !== 'url') continue
    const href = node['href']
    if (typeof href !== 'string' || !href.startsWith('#') || href.length < 2) continue
    let fragment: string
    try { fragment = decodeURIComponent(href.slice(1)) } catch { continue }
    if (ids.has(fragment)) continue
    const target = aliases.get(fragment.toLowerCase())
    if (!target || target === fragment) continue
    const from = href.slice(1).replace(/(?:%[89A-Fa-f][0-9A-Fa-f])+/gu, (run) => {
      try { return decodeURIComponent(run) } catch { return run }
    })
    const to = encodeFragment(target)
    node['href'] = `#${to}`
    diagnostics.push({ code: 'link-fragment-case-rewritten', severity: 'hint', channel: 'parse', path,
      message: `Rewrote link fragment #${from} to #${to}, the one heading id it matches without regard to case.` })
  }
  return diagnostics
}
