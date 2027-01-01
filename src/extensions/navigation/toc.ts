import { groupId } from '../group-id.ts'
import { pushAll } from '../../arrays.ts'
import { type Attrs, type Block, type BlockExtensionNode, type DirectiveNode, type DocumentNode,
  type Inline, type InlineExtensionNode, type ListItemNode, type ListNode, type Node } from '../../ast.ts'
import { coreFallback } from '../core-fallback.ts'
import { element, fragment, type OutputAttribute, type OutputNode, text } from '../output.ts'
import { restyled } from '../restyled.ts'
import { bundleOf, type ExtensionBundle } from '../standard/bundle.ts'
import { type ExtensionRenderer, type ExtensionRenderHost } from '../types.ts'
import { utf8Length } from '../../positions.ts'
import { cloneScoped } from '../../snippet-marks.ts'
import { declare, derivedInlines, documentScope, fileOf, headingId, isTopLevel, type PlacedHeading, rewriteTree, topLevelHeadings,
  visitTree } from './common.ts'

/** Options of {@link tableOfContents}. */
export interface TableOfContentsOptions {
  /** Lowest heading level listed (1-6). Default 1. */
  minLevel?: number
  /** Highest heading level listed (1-6). Default 6. */
  maxLevel?: number
  /** List element of the entries. Default `'ul'`. */
  listType?: 'ul' | 'ol'
  /** Class of the `<nav>`. Default `'toc'`. */
  cssClass?: string
  /** Where the table goes. Default `'top'`. */
  position?: 'top' | 'bottom'
  /** Writes a `<details>` disclosure instead of the `<nav>`. Default false. */
  collapsible?: boolean
  /** Summary of the disclosure. Default `'Table of Contents'`. */
  summary?: string
  /** Opens the disclosure. Default false. */
  open?: boolean
}

interface Entry {
  level: number
  id: string
  text: Inline[]
}

function entry(placed: PlacedHeading): Entry | null {
  const id = headingId(placed.heading)
  return id === undefined ? null : { level: placed.heading.level, id, text: derivedInlines(placed) }
}

function emptyList(ordered: boolean): ListNode {
  return { type: 'list', marker: ordered ? { kind: 'ordered', style: '1', delimiter: '.' } : { kind: 'bullet', char: '-' },
    spacing: 'tight', children: [] }
}

/** A deeper entry nests under the item before it; a shallower one closes the lists deeper than it. */
function entryList(entries: readonly Entry[], ordered: boolean): ListNode | null {
  const first = entries[0]
  if (first === undefined) return null
  const root = emptyList(ordered)
  const stack = [{ level: first.level, list: root }]
  for (const item of entries) {
    let top = stack[stack.length - 1]!
    const last = top.list.children[top.list.children.length - 1]
    if (last !== undefined && item.level > top.level) {
      const nested = emptyList(ordered)
      last.children.push(nested)
      top = { level: item.level, list: nested }
      stack.push(top)
    } else if (last !== undefined) {
      while (stack.length > 1 && item.level <= stack[stack.length - 2]!.level) stack.pop()
      top = stack[stack.length - 1]!
      top.level = item.level
    }
    const link: Inline = { type: 'link', href: `#${item.id}`, children: item.text }
    const listItem: ListItemNode = { type: 'list_item', children: [{ type: 'paragraph', children: [link] }] }
    top.list.children.push(listItem)
  }
  return root
}

function clampLevel(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : Math.min(6, Math.max(1, Math.trunc(value)))
}

const TOC = 'carve.toc'

/**
 * A table of contents of the top-level headings, inserted at the top or bottom of the render view (C2-X-053). Its
 * fallback is the list of links; `tocRenderer` writes it inside a named `<nav>`.
 */
export function tableOfContents(options: TableOfContentsOptions = {}): ExtensionBundle {
  const minLevel = clampLevel(options.minLevel, 1)
  const maxLevel = clampLevel(options.maxLevel, 6)
  const ordered = options.listType === 'ol'
  const props: Record<string, unknown> = {}
  if (options.collapsible === true) {
    props['collapsible'] = true
    props['summary'] = options.summary ?? 'Table of Contents'
    if (options.open === true) props['open'] = true
  }
  return bundleOf({
    name: TOC, version: '1', props: { collapsible: 'boolean', summary: 'string', open: 'boolean' },
    slots: { list: { kind: 'block' } }, children: 'none',
    documentTransform: { transform(view: DocumentNode): DocumentNode {
      const entries: Entry[] = []
      for (const placed of topLevelHeadings(view)) {
        if (placed.heading.level < minLevel || placed.heading.level > maxLevel) continue
        const found = entry(placed)
        if (found !== null) entries.push(found)
      }
      const list = entryList(entries, ordered)
      if (list === null) return view
      declare(view, TOC, ['list'])
      const toc: BlockExtensionNode = { type: 'block_extension', name: TOC, version: '1', children: [],
        attrs: { classes: [options.cssClass ?? 'toc'] }, slots: { list: [list] }, fallback: coreFallback(cloneScoped([list]), true) }
      if (Object.keys(props).length > 0) toc.props = { ...props }
      if (options.position === 'bottom') view.children.push(toc)
      else view.children.unshift(toc)
      return view
    } },
  }, { [TOC]: TOC_RENDERER })
}

const PLACEMENT = 'carve.tocPlacement'
const WINDOW_KEYS = new Set(['depth', 'from', 'to'])
const PLACEMENT_BUDGET_BYTES = 1_000_000
const PLACEMENT_BUDGET_FACTOR = 8
interface PlacementPlan { list: ListNode | null; cost: number; entries: number }
const SAFE_TOC_TEXT = /^[A-Za-z0-9 _]*$/u
const SAFE_TOC_ID = /^[A-Za-z0-9_-]*$/u

function windowOf(attrs: Attrs | undefined): { minLevel: number, maxLevel: number } {
  const value = (name: string): number | undefined => {
    const pair = attrs?.keyValues?.find(([key]) => key === name)
    return pair === undefined ? undefined : Number.parseInt(pair[1], 10)
  }
  const from = value('from')
  const to = value('to')
  if (from !== undefined || to !== undefined) {
    const low = clampLevel(from, 1)
    const high = clampLevel(to, 6)
    return low <= high ? { minLevel: low, maxLevel: high } : { minLevel: high, maxLevel: low }
  }
  return { minLevel: 1, maxLevel: clampLevel(value('depth'), 6) }
}

function placementAttrs(attrs: Attrs | undefined): Attrs {
  const result: Attrs = { classes: ['toc', ...(attrs?.classes ?? []).filter((name) => name !== 'toc')] }
  if (attrs?.id !== undefined) result.id = attrs.id
  const pairs = (attrs?.keyValues ?? []).filter(([key]) => !WINDOW_KEYS.has(key))
  if (pairs.length > 0) result.keyValues = pairs
  return result
}

const NO_FIELDS: ReadonlySet<string> = new Set()
const POSITION_FIELDS: ReadonlySet<string> = new Set(['pos', 'segments'])

/** The UTF-8 length of `value` as JSON without the fields `without` names, also where it nests too deep for `JSON.stringify`. */
function jsonLength(value: unknown, without = NO_FIELDS): number {
  try {
    return utf8Length(JSON.stringify(value, (key: string, field: unknown) => without.has(key) ? undefined : field))
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  let length = 0
  const pending = [value]
  while (pending.length > 0) {
    const item = pending.pop()
    if (typeof item !== 'object' || item === null) {
      length += utf8Length(JSON.stringify(item ?? null))
      continue
    }
    const fields = Object.entries(item).filter(([key, field]) => Array.isArray(item) || (field !== undefined && !without.has(key)))
    // The brackets, the commas between the fields, and the keys with their colons.
    length += 2 + Math.max(0, fields.length - 1)
    if (!Array.isArray(item)) for (const [key] of fields) length += utf8Length(JSON.stringify(key)) + 1
    for (const [, field] of fields) pending.push(field)
  }
  return length
}

function placement(directive: DirectiveNode, plan: PlacementPlan, budget: { left: number }, depth: number,
  fallbackBody: Block[]): BlockExtensionNode {
  const list = plan.list
  const body: Block[] = directive.children
  const fallback: Block[] = []
  if (directive.title !== undefined) {
    fallback.push({ type: 'paragraph', children: [{ type: 'strong', children: coreFallback(cloneScoped(directive.title), true) }] })
  }
  pushAll(fallback, coreFallback(fallbackBody, true))
  // Both the registered renderer and the renderer-free fallback read the same bounded list slot.
  const authoredCost = directive.attrs === undefined && directive.title === undefined && directive.groupLabel === undefined
    ? 0 : 6 * jsonLength([directive.attrs, directive.title, directive.groupLabel])
  const cost = plan.cost + 2 * depth * plan.entries + authoredCost
  const includeList = list !== null && cost <= budget.left
  if (includeList) {
    budget.left -= cost
    fallback.push(...coreFallback([list!]))
  }
  const slots: Record<string, Node[]> = { body, list: includeList ? [list!] : [] }
  if (directive.title !== undefined) slots['title'] = directive.title
  const node: BlockExtensionNode = { type: 'block_extension', name: PLACEMENT, version: '1', children: [],
    attrs: placementAttrs(directive.attrs), slots, fallback }
  if (directive.groupLabel !== undefined) node.props = { label: directive.groupLabel }
  if (directive.lang !== undefined) node.lang = directive.lang
  if (directive.dir !== undefined) node.dir = directive.dir
  if (directive.pos !== undefined) node.pos = directive.pos
  return node
}

function simpleListCost(entries: readonly Entry[], minLevel: number): number | undefined {
  let cost = 64
  let previous = 0
  for (const item of entries) {
    if (!SAFE_TOC_ID.test(item.id)) return undefined
    let text = ''
    for (const inline of item.text) {
      if (inline.type !== 'text' || !SAFE_TOC_TEXT.test(inline.value) ||
        Object.keys(inline).some((key) => !['type', 'value', 'pos', 'segments'].includes(key))) return undefined
      text += inline.value
    }
    // Link and item tags, one line break, and indentation at this heading's list level.
    cost += utf8Length(item.id) + utf8Length(text) + 42 + 2 * (item.level - minLevel)
    if (previous !== 0 && item.level > previous) cost += 30 // a nested list opens and closes
    previous = item.level
  }
  return cost
}

function placementPlan(entries: readonly Entry[], minLevel: number, maxLevel: number, repeated: boolean): PlacementPlan {
  const selected = entries.filter((item) => item.level >= minLevel && item.level <= maxLevel)
  const list = entryList(selected, false)
  // Positions do not render in the generated list; callers may have requested them only for diagnostics.
  // The remaining JSON includes every authored byte; six times its length covers HTML entity expansion.
  const cost = list === null || !repeated ? 0 : simpleListCost(selected, minLevel) ?? 6 * jsonLength(list, POSITION_FIELDS) + 512
  return { list, cost, entries: selected.length }
}

/**
 * Writes a table of contents at each `toc` directive: the directive is claimed (C2-X-053) and its headings window comes
 * from `{depth=N}` or `{from=X to=Y}`. Without this extension the directive stays the core `<div class="toc">`.
 */
export function tocPlacement(): ExtensionBundle {
  return bundleOf({
    name: PLACEMENT, version: '1', props: { label: 'string' }, children: 'none',
    slots: { title: { kind: 'inline', optional: true }, body: { kind: 'block' }, list: { kind: 'block' } },
    documentTransform: { transform(view: DocumentNode): DocumentNode {
      const entries: Entry[] = []
      const outside = documentScope(view)
      let directives = 0
      visitTree(view, (node, ancestors) => {
        if (node.type === 'directive' && node.kind === 'toc') directives++
        // carve#6531: the placed table lists the top-level headings, as tableOfContents does.
        if (node.type !== 'heading' || !isTopLevel(ancestors)) return
        const found = entry({ heading: node, include: fileOf(node, ancestors) ?? outside })
        if (found !== null) entries.push(found)
      }, false)
      if (directives === 0) return view
      declare(view, PLACEMENT, ['title', 'body', 'list'])
      const plans = new Map<number, PlacementPlan>()
      // One placement cannot amplify its headings across the document. Repeated placements need an independent
      // upper bound because a supplied tree may claim any srcByteLength.
      const sourceBytes = directives === 1 ? view.srcByteLength ?? 0 :
        Math.min(view.srcByteLength ?? 0, jsonLength(view))
      const budget = { left: Math.max(PLACEMENT_BUDGET_BYTES, PLACEMENT_BUDGET_FACTOR * sourceBytes) }
      const openLevels: number[] = []
      const rewritePlacement = (node: Node, ancestors: readonly Node[]): Node[] | undefined => {
        if (node.type === 'heading' && isTopLevel(ancestors)) {
          while (openLevels.length > 0 && openLevels[openLevels.length - 1]! >= node.level) openLevels.pop()
          openLevels.push(node.level)
        }
        if (node.type !== 'directive' || node.kind !== 'toc') return undefined
        // The authored body renders before this nav. Transform nested placements first, then charge this one.
        const fallbackBody = cloneScoped(node.children)
        rewriteTree(node, rewritePlacement, false, false, [...ancestors])
        const { minLevel, maxLevel } = windowOf(node.attrs)
        const key = minLevel * 10 + maxLevel
        let plan = plans.get(key)
        if (plan === undefined) {
          plan = placementPlan(entries, minLevel, maxLevel, directives > 1)
          plans.set(key, plan)
        }
        return [placement(node, plan, budget, openLevels.length + ancestors.length - 1, fallbackBody)]
      }
      rewriteTree(view, rewritePlacement, false, false)
      return view
    } },
  }, { [PLACEMENT]: PLACEMENT_RENDERER })
}

function navName(host: ExtensionRenderHost, node: Node): OutputAttribute[] {
  const authored = node.attrs?.keyValues?.some(([key]) => ['aria-label', 'aria-labelledby'].includes(key.toLowerCase()))
  const label = host.labels['tocNav'] ?? 'Table of contents'
  return authored === true || label === '' ? [] : [['aria-label', label]]
}

/** C2-H-016: the name of the nav goes in front of its source line, as the last authored keys. */
function namedAttributes(host: ExtensionRenderHost, node: Node, name: readonly OutputAttribute[]): OutputAttribute[] {
  const keyValues = [...node.attrs?.keyValues ?? [], ...name.map(([key, value]): [string, string] => [key, String(value)])]
  return host.attributes(name.length === 0 ? node : restyled(node, { ...node.attrs, keyValues }), { block: true })
}

function renderToc(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
  if (node.type !== 'block_extension') throw new TypeError('carve.toc is a block extension')
  const list = host.blocks(node.slots?.['list'] ?? [], host.blockDepth + 1)
  const close = text(`\n${'  '.repeat(host.blockDepth)}`)
  const attributes = host.attributes(node, { block: true })
  if (node.props?.['collapsible'] === true) {
    const summary = typeof node.props['summary'] === 'string' ? node.props['summary'] : 'Table of Contents'
    if (node.props['open'] === true) attributes.push(['open', true])
    return element('details', attributes, [text(`\n${'  '.repeat(host.blockDepth + 1)}`),
      element('summary', [], [text(summary)]), text('\n'), list, close])
  }
  return element('nav', [...attributes, ...navName(host, node)], [text('\n'), list, close])
}

/** The title and label lines of a placed table, and the attributes that name its nav. */
function placementHead(node: BlockExtensionNode, host: ExtensionRenderHost): { head: OutputNode[], name: OutputAttribute[] } {
  const title = node.slots?.['title'] ?? []
  const label = node.props?.['label']
  const head: OutputNode[] = []
  let name = navName(host, node)
  if (title.length > 0) {
    const id = name.length === 0 ? '' : groupId(host, 'toc-title')
    if (id !== '') name = [['aria-labelledby', id]]
    const attributes: OutputAttribute[] = id === '' ? [['class', 'admonition-title']] : [['class', 'admonition-title'], ['id', id]]
    head.push(element('p', attributes, [host.inlines(title)]))
  }
  if (typeof label === 'string' && label !== '') head.push(element('p', [['class', 'div-label']], [text(label)]))
  return { head, name }
}

function renderPlacement(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
  if (node.type !== 'block_extension') throw new TypeError('carve.tocPlacement is a block extension')
  const body = node.slots?.['body'] ?? []
  const list = node.slots?.['list'] ?? []
  const { head, name } = placementHead(node, host)
  const inner = '  '.repeat(host.blockDepth + 1)
  const close = '  '.repeat(host.blockDepth)
  const children: OutputNode[] = head.flatMap((line) => [text(`\n${inner}`), line])
  if (list.length > 0) children.push(text('\n'), host.blocks(list, host.blockDepth + 1))
  if (children.length > 0) children.push(text(`\n${close}`))
  const nav = element('nav', namedAttributes(host, node, name), children)
  // The host indents the first line (C2-H-042); the body is written at the depth of the table.
  return body.length === 0 ? nav : fragment([host.blocks(body, host.blockDepth), text(`\n${close}`), nav])
}

/** The renderers of `carve.toc` and `carve.tocPlacement`, for both modes (C2-X-052): the output holds no script. */
const TOC_RENDERER: ExtensionRenderer = { version: '1', render: renderToc, buildTime: renderToc }
const PLACEMENT_RENDERER: ExtensionRenderer = { version: '1', render: renderPlacement, buildTime: renderPlacement }
export const tocRenderers: Readonly<Record<string, ExtensionRenderer>> = { [TOC]: TOC_RENDERER, [PLACEMENT]: PLACEMENT_RENDERER }
