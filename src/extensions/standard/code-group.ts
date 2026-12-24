import { groupId } from '../group-id.ts'
import type { Attrs, Block, BlockExtensionNode, CodeBlockNode, InlineExtensionNode, Node } from '../../ast.ts'
import { element, type OutputAttribute, type OutputNode, raw, text } from '../output.ts'
import type { ExtensionClaim, ExtensionRenderer, ExtensionRenderHost } from '../types.ts'
import type { ExtensionBundle } from './bundle.ts'
import { type TabsMode } from '../tabs.ts'
import { CarveOptionError } from '../../options.ts'
import { restyled } from '../restyled.ts'

export interface CodeGroupOptions {
  /** `css` (default): radio inputs, no script. `aria`: tab roles, needs a script to switch panels. */
  mode?: TabsMode
  wrapperClass?: string
  panelClass?: string
  labelClass?: string
  radioClass?: string
  /** Prefix of the generated ids. Default `codegroup`. */
  idPrefix?: string
  /** Name of the group; default the `codeGroup` label (C2-H-125). */
  groupLabel?: string
  /** Replaces the core code block HTML of a panel. */
  highlighter?: (code: string, language: string | undefined) => string
}

/** `node` is what the panel renders: the code block, or a node a document transform put in its place. */
interface Panel { block: CodeBlockNode, node: Block, label: string, selected: boolean }

function transform(claim: ExtensionClaim): BlockExtensionNode | null {
  if (claim.form !== 'div') return null
  const panels = claim.body.filter((node) => node.type !== 'comment')
  // Like tabs (C2-X-040): other blocks keep the div, so no authored content is dropped.
  if (panels.length === 0 || !panels.every((node) => node.type === 'code_block')) return null
  return { type: 'block_extension', name: 'carve.codeGroup', version: '1', children: [], slots: { panels },
    fallback: structuredClone(claim.body) }
}

/** The code block of a panel; a transform such as codeCallouts may have replaced it by a node with it as fallback. */
function codeOf(node: Node): CodeBlockNode | null {
  if (node.type === 'code_block') return node
  const code = node.type === 'block_extension' && node.fallback.length === 1 ? node.fallback[0] : undefined
  return code?.type === 'code_block' ? { ...code, ...(node.attrs === undefined ? {} : { attrs: node.attrs }),
    ...(node.lang === undefined ? {} : { lang: node.lang }), ...(node.dir === undefined ? {} : { dir: node.dir }) } : null
}

function panelsOf(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): Panel[] {
  const panels: Panel[] = []
  for (const child of node.slots?.['panels'] ?? []) {
    const block = codeOf(child)
    if (block === null) continue
    const title = block.title === undefined ? '' : host.plainText(block.title).trim()
    const label = block.groupLabel?.trim() || title || block.syntax || `Code ${panels.length + 1}`
    panels.push({ block, node: child as Block, label, selected: false })
  }
  const marked = panels.findIndex((panel) => panel.block.attrs?.keyValues?.some(([key]) => key === 'selected') === true)
  const selected = panels[marked < 0 ? 0 : marked]
  if (selected !== undefined) selected.selected = true
  return panels
}

function withoutSelected(node: Block): Block {
  const keyValues = node.attrs?.keyValues
  if (keyValues === undefined || !keyValues.some(([key]) => key === 'selected')) return node
  const rest = keyValues.filter(([key]) => key !== 'selected')
  const attrs: Attrs = { ...node.attrs }
  if (rest.length === 0) delete attrs.keyValues
  else attrs.keyValues = rest
  return restyled(node, attrs)
}

function authored(attrs: Attrs | undefined, name: string): boolean {
  return attrs?.keyValues?.some(([key]) => key.toLowerCase() === name) === true
}

/** The rendering state of one configured code group. */
class CodeGroupRendering {
  private readonly options: CodeGroupOptions
  private readonly mode: TabsMode
  private readonly wrapperClass: string
  private readonly panelClass: string
  private readonly labelClass: string
  private readonly radioClass: string
  private readonly idPrefix: string

  constructor(options: CodeGroupOptions) {
    this.options = options
    this.mode = options.mode ?? 'css'
    this.wrapperClass = options.wrapperClass ?? 'code-group'
    this.panelClass = options.panelClass ?? 'code-group-panel'
    this.labelClass = options.labelClass ?? 'code-group-label'
    this.radioClass = options.radioClass ?? 'code-group-radio'
    this.idPrefix = options.idPrefix ?? 'codegroup'
  }

  private wrapper(node: Node, host: ExtensionRenderHost, role: string, children: readonly OutputNode[]): OutputNode {
    const attrs = node.attrs
    const name = this.options.groupLabel ?? host.labels['codeGroup'] ?? 'Code examples'
    const keyValues: [string, string][] = [...(attrs?.keyValues ?? [])]
    if (!authored(attrs, 'role')) keyValues.push(['role', role])
    if (name !== '' && !authored(attrs, 'aria-label') && !authored(attrs, 'aria-labelledby')) keyValues.push(['aria-label', name])
    const classes = [this.wrapperClass, ...(attrs?.classes ?? []).filter((name) => name !== this.wrapperClass)]
    return element('div', host.attributes(restyled(node, { ...(attrs?.id === undefined ? {} : { id: attrs.id }), classes,
      keyValues }), { block: true }), children)
  }

  private code(panel: Panel, host: ExtensionRenderHost): OutputNode {
    if (this.options.highlighter !== undefined) {
      const html = raw(this.options.highlighter(panel.block.value.replace(/\n+$/, ''), panel.block.syntax))
      const caption = panel.block.caption?.children
      if (caption === undefined) return html
      const [only] = caption
      const content = caption.length === 1 && only?.type === 'paragraph' ? host.inlines(only.children) : host.blocks(caption)
      return element('figure', host.attributes(withoutSelected(panel.node), { block: true }),
        [html, element('figcaption', [], [content])])
    }
    return host.blocks([withoutSelected(panel.node)])
  }

  private renderCss(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
    const panels = panelsOf(node, host)
    const group = groupId(host, this.idPrefix)
    const controls: OutputNode[] = []
    const bodies: OutputNode[] = []
    for (const [at, panel] of panels.entries()) {
      const id = `${group}-tab-${at + 1}`
      const input: OutputAttribute[] = [['type', 'radio'], ['name', group], ['id', id], ['class', this.radioClass]]
      if (panel.selected) input.push(['checked', true])
      controls.push(element('input', input), element('label', [['for', id], ['class', this.labelClass]], [text(panel.label)]))
      bodies.push(element('div', [['class', this.panelClass], ['role', 'group'], ['aria-label', panel.label]],
        [this.code(panel, host)]))
    }
    return this.wrapper(node, host, 'group', [...controls, ...bodies])
  }

  private renderAria(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
    const panels = panelsOf(node, host)
    const group = groupId(host, this.idPrefix)
    const controls: OutputNode[] = []
    const bodies: OutputNode[] = []
    for (const [at, panel] of panels.entries()) {
      const tab = `${group}-tab-${at + 1}`
      const body = `${group}-panel-${at + 1}`
      const button: OutputAttribute[] = [['type', 'button'], ['role', 'tab'], ['id', tab], ['aria-selected', String(panel.selected)],
        ['aria-controls', body], ['class', this.labelClass]]
      const panelAttributes: OutputAttribute[] = [['role', 'tabpanel'], ['id', body], ['aria-labelledby', tab],
        ['class', this.panelClass]]
      if (!panel.selected) {
        button.push(['tabindex', '-1'])
        panelAttributes.push(['hidden', true])
      }
      controls.push(element('button', button, [text(panel.label)]))
      bodies.push(element('div', panelAttributes, [this.code(panel, host)]))
    }
    return this.wrapper(node, host, 'tablist', [...controls, ...bodies])
  }

  private renderStatic(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
    return this.wrapper(node, host, 'group', panelsOf(node, host).map((panel) => element('section',
      [['class', this.panelClass]], [element('h3', [['class', this.labelClass]], [text(panel.label)]), this.code(panel, host)])))
  }

  bundle(): ExtensionBundle {
    const renderer: ExtensionRenderer = {
      version: '1',
      render: (node, host) => this.mode === 'aria' ? this.renderAria(node, host) : this.renderCss(node, host),
      buildTime: (node, host) => this.renderStatic(node, host),
      ...(this.options.highlighter === undefined ? {} : { trustedRaw: true }),
    }
    return {
      extensions: [{ name: 'carve.codeGroup', version: '1', matcher: { form: 'div', name: 'code-group' }, props: {},
        slots: { panels: { kind: 'block', minItems: 1 } }, children: 'none', transform }],
      renderers: { 'carve.codeGroup': renderer },
    }
  }
}

/** `::: code-group` of code blocks as one switcher with a panel per block. */
export function codeGroup(options: CodeGroupOptions = {}): ExtensionBundle {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new CarveOptionError('options', 'not an object')
  }
  const mode = options.mode ?? 'css'
  if (mode !== 'css' && mode !== 'aria') throw new CarveOptionError('mode', `unknown code group mode ${String(mode)}`)
  const keys = new Set(['mode', 'wrapperClass', 'panelClass', 'labelClass', 'radioClass', 'idPrefix', 'groupLabel', 'highlighter'])
  for (const key of Object.keys(options)) if (!keys.has(key)) {
    throw new CarveOptionError(key, 'unknown code group option', 'unknown-option')
  }
  for (const [name, value] of Object.entries({ wrapperClass: options.wrapperClass, panelClass: options.panelClass,
    labelClass: options.labelClass, radioClass: options.radioClass, idPrefix: options.idPrefix, groupLabel: options.groupLabel })) {
    if (value !== undefined && typeof value !== 'string') throw new CarveOptionError(name, 'not a string')
  }
  if (options.highlighter !== undefined && typeof options.highlighter !== 'function') {
    throw new CarveOptionError('highlighter', 'not a function')
  }
  return new CodeGroupRendering(options).bundle()
}
