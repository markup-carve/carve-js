import { groupId } from './group-id.ts'
import { type Block, type BlockExtensionNode, type DivNode, type InlineExtensionNode, type Node } from '../ast.ts'
import { element, type OutputAttribute, type OutputNode, text } from './output.ts'
import { plainText } from '../ast-text.ts'
import { claimedSourceName, divSource, noteClaimed, remainingAttrs } from './claims.ts'
import { type ExtensionClaim, type ExtensionDefinition, type ExtensionRenderer, type ExtensionRenderHost } from './types.ts'
import { append } from '../append.ts'
import { CarveOptionError } from '../options.ts'
import { type ExtensionBundle } from './standard/bundle.ts'
import { restyled } from './restyled.ts'

function tabNode(node: DivNode): BlockExtensionNode {
  const title = node.title ?? []
  const fallback: Block[] = []
  if (title.length > 0) fallback.push({ type: 'paragraph', children: [{ type: 'strong', children: title }] })
  append(fallback, structuredClone(node.children))
  const result: BlockExtensionNode = {
    type: 'block_extension', name: 'carve.tab', version: '1', children: [],
    slots: { title, body: node.children }, fallback, source: divSource(node, 'tab'),
  }
  if (node.pos !== undefined) result.pos = node.pos
  const attrs = node.attrs === undefined ? undefined : remainingAttrs(node.attrs)
  if (attrs !== undefined) result.attrs = attrs
  if (node.lang !== undefined) result.lang = node.lang
  if (node.dir !== undefined) result.dir = node.dir
  noteClaimed(node, result)
  return result
}

function isTab(node: Block, claim: Extract<ExtensionClaim, { form: 'div' }>): node is DivNode {
  return node.type === 'div' && claimedSourceName(claim, node) === 'tab' && node.title !== undefined &&
    plainText(node.title).trim() !== ''
}

function tabsTransform(claim: ExtensionClaim): BlockExtensionNode | null {
  if (claim.form !== 'div' || claim.body.length === 0 || !claim.body.every((node) => isTab(node, claim))) return null
  const tabs = claim.body.filter((node): node is DivNode => isTab(node, claim)).map(tabNode)
  const attrs = claim.attrs === undefined ? undefined : remainingAttrs(claim.attrs)
  return { type: 'block_extension', name: 'carve.tabs', version: '1', children: [],
    slots: { tabs }, fallback: structuredClone(tabs.flatMap((tab) => tab.fallback)),
    ...(attrs === undefined ? {} : { attrs }) }
}

/** C2-X-039 to C2-X-042: the standard extension uses the same registration shape as a host extension. */
export const tabExtension: ExtensionDefinition = {
  name: 'carve.tab', version: '1', parent: { name: 'carve.tabs', slot: 'tabs' }, props: {},
  children: 'none',
  slots: { title: { kind: 'inline', optional: true }, body: { kind: 'block' } },
}

export const tabsExtension: ExtensionDefinition = {
  name: 'carve.tabs', version: '1', matcher: { form: 'div', name: 'tabs' }, props: {},
  children: 'none',
  slots: { tabs: { kind: 'block_extension', name: 'carve.tab', minItems: 1 } }, transform: tabsTransform,
}

export const tabsExtensions: readonly ExtensionDefinition[] = [tabExtension, tabsExtension]

function selectedTab(tabs: readonly Node[]): number {
  const marked = tabs.findIndex((tab) => tab.attrs?.keyValues?.some(([key]) => key === 'selected') === true)
  return marked < 0 ? 0 : marked
}

/** C2-X-043: the interactive channel offers CSS radios or semantic ARIA controls. */
export type TabsMode = 'css' | 'aria'

export interface TabsOptions { mode?: TabsMode }

export function standardTabsRenderer(options: TabsOptions = {}): ExtensionRenderer {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new CarveOptionError('options', 'not an object')
  }
  for (const key of Object.keys(options)) if (key !== 'mode') {
    throw new CarveOptionError(key, 'unknown tabs option', 'unknown-option')
  }
  if (options.mode !== undefined && options.mode !== 'css' && options.mode !== 'aria') {
    throw new CarveOptionError('mode', 'invalid tabs mode')
  }
  return { version: '1', render: (node, host) => renderTabs(node, host, options.mode ?? 'css'), buildTime: renderStaticTabs }
}

function wrapper(node: BlockExtensionNode, host: ExtensionRenderHost, role: string): OutputAttribute[] {
  const keyValues: [string, string][] = [...(node.attrs?.keyValues ?? [])]
  const authored = (key: string): boolean => keyValues.some(([name]) => name.toLowerCase() === key)
  if (!authored('role')) keyValues.push(['role', role])
  if (!authored('aria-label') && !authored('aria-labelledby')) {
    const label = host.labels['tabsGroup'] ?? 'Tabs'
    if (label !== '') keyValues.push(['aria-label', label])
  }
  return host.attributes(restyled(node, { ...(node.attrs ?? {}), classes: ['tabs', ...(node.attrs?.classes ?? [])], keyValues }),
    { block: true })
}

/** The language and the direction of a tab, for each element that writes a part of it. */
function locale(tab: Node): OutputAttribute[] {
  return [...(tab.lang === undefined ? [] : [['lang', tab.lang] as const]), ...(tab.dir === undefined ? [] : [['dir', tab.dir] as const])]
}

function renderTab(tab: Node, at: number, selected: number, group: string, mode: 'css' | 'aria', host: ExtensionRenderHost): {
  control: OutputNode[], panel: OutputNode[]
} {
  if (tab.type !== 'block_extension') return { control: [], panel: [] }
  const title = tab.slots?.['title'] ?? []
  const body = tab.slots?.['body'] ?? []
  const label = title.length === 0 ? `Tab ${at + 1}` : host.plainText(title)
  const shownTitle = title.length === 0 ? text(label) : host.inlines(title)
  const id = `${group}-${at}`
  if (mode === 'aria') {
    const button: OutputAttribute[] = [['type', 'button'], ['role', 'tab'], ['id', id], ['aria-selected', String(at === selected)],
      ['aria-controls', `${id}-panel`], ...locale(tab)]
    const panel: OutputAttribute[] = [['class', 'tab-panel'], ['role', 'tabpanel'], ['id', `${id}-panel`], ['aria-labelledby', id],
      ...locale(tab)]
    if (at !== selected) {
      button.push(['tabindex', '-1'])
      panel.push(['hidden', true])
    }
    return { control: [element('button', button, [shownTitle])], panel: [element('div', panel, [host.blocks(body)])] }
  }
  // C2-X-048: the host maps the generated radio name as it maps the ids.
  const input: OutputAttribute[] = [['type', 'radio'], ['name', group], ['id', id]]
  if (at === selected) input.push(['checked', true])
  return {
    control: [element('input', input), element('label', [['for', id], ...locale(tab)], [shownTitle])],
    panel: [element('div', [['class', 'tab-panel'], ['role', 'group'], ['aria-label', label], ...locale(tab)],
      [host.blocks(body)])],
  }
}

function renderTabs(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost, mode: 'css' | 'aria'): OutputNode {
  if (node.type !== 'block_extension') throw new TypeError('carve.tabs is a block extension')
  const tabs = node.slots?.['tabs'] ?? []
  const suffixes = tabs.flatMap((_, at) => mode === 'aria' ? [`-${at}`, `-${at}-panel`] : [`-${at}`])
  const group = groupId(host, 'tabs', suffixes)
  const selected = selectedTab(tabs)
  const controls: OutputNode[] = []
  const panels: OutputNode[] = []
  tabs.forEach((tab, at) => {
    const rendered = renderTab(tab, at, selected, group, mode, host)
    controls.push(...rendered.control)
    panels.push(...rendered.panel)
  })
  return element('div', wrapper(node, host, mode === 'aria' ? 'tablist' : 'group'), [...controls, ...panels])
}

/** C2-X-043: static tabs render as self-contained sections without controls or generated ids. */
function renderStaticTabs(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
  if (node.type !== 'block_extension') throw new TypeError('carve.tabs is a block extension')
  const sections: OutputNode[] = []
  for (const tab of node.slots?.['tabs'] ?? []) {
    if (tab.type !== 'block_extension') continue
    sections.push(element('section', [['class', 'tabs-panel'], ...locale(tab)], [
      element('h3', [['class', 'tabs-label']], [host.inlines(tab.slots?.['title'] ?? [])]),
      host.blocks(tab.slots?.['body'] ?? []),
    ]))
  }
  return element('div', wrapper(node, host, 'group'), sections)
}

/** C2-X-043 to C2-X-048: both channels keep all panel content. */
export const tabsRenderer: ExtensionRenderer = standardTabsRenderer()

/** The two definitions and renderer are registered as one standard bundle. */
export function tabs(options: TabsOptions = {}): ExtensionBundle {
  return { extensions: tabsExtensions, renderers: { 'carve.tabs': standardTabsRenderer(options) } }
}
