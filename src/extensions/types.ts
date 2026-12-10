import { type Attrs, type Block, type BlockExtensionNode, type CodeBlockNode, type DivNode, type DocumentNode,
  type LeafExtensionNode,
  type Inline, type InlineExtensionNode, type Node } from '../ast.ts'
import { type Mode, type Profile, type UrlPolicy } from '../options.ts'
import type { ContentOutput, OutputAttribute, OutputNode } from './output.ts'

export interface ExtensionSource {
  form: 'inline' | 'leaf' | 'div' | 'fence'
  name: string
  body: string
  title?: string
  groupLabel?: string
}

export interface ExtensionSlot {
  kind: 'block' | 'inline' | 'block_extension' | 'inline_extension'
  name?: string
  optional?: boolean
  minItems?: number
}

export type ExtensionClaim =
  | { form: 'div', name: string, title?: string, label?: string, attrs?: Attrs, body: Block[], node: DivNode,
    source: ExtensionSource }
  | { form: 'fence', name: string, title?: string, label?: string, attrs?: Attrs, value: string, node: CodeBlockNode,
    source: ExtensionSource }
  | { form: 'inline', name: string, attrs?: Attrs, children: Inline[], node: InlineExtensionNode,
    source: ExtensionSource }
  | { form: 'leaf', name: string, attrs?: Attrs, children: Inline[], node: LeafExtensionNode,
    source: ExtensionSource }

export interface ExtensionDefinition {
  name: string
  version: string
  matcher?: { form: ExtensionSource['form'], name: string }
  props: Readonly<Record<string, 'string' | 'number' | 'boolean' | 'object' | 'array'>>
  slots: Readonly<Record<string, ExtensionSlot>>
  children?: 'none'
  transform?: (claim: ExtensionClaim) => BlockExtensionNode | InlineExtensionNode | null
  parent?: { name: string, slot: string }
  /** C2-X-053: a document transform the extension registers; it runs in registration order on the render view. */
  documentTransform?: DocumentTransform
}

/**
 * The host hooks of the standard catalog, outside the frozen contract: `carve.semanticSpan` (C2-X-066) and
 * `carve.smartQuotes` (C2-X-075) set them. Of several registrations, the last that sets a hook wins.
 */
export interface CatalogExtensionDefinition extends ExtensionDefinition {
  /** The semantic span keys from inside out, each with the attribute a value maps to; replaces C2-H-075's order. */
  semanticKeys?: readonly (readonly [string, string | null])[]
  /** The opening and closing double, then single, quote glyphs of smart typography. */
  quotes?: readonly [string, string, string, string]
  /** The glyph of the apostrophe (C2-I-105) while `quotes` is set; `’` when it is not given. */
  apostrophe?: string
}

/** C2-X-053: one host transform of a copy of the resolved document view; a failure names its extension (C2-X-050). */
export interface DocumentTransform {
  transform(view: DocumentNode): DocumentNode
  /** A conservative check; false means this transform cannot change the view. */
  appliesTo?(view: DocumentNode): boolean
}

/** A document transform given to `renderWithDocumentTransforms` apart from any extension, named for its diagnostics. */
export interface NamedDocumentTransform extends DocumentTransform {
  readonly name: string
}

/** C2-X-033: the render host, with these members and no others. */
export interface ExtensionRenderHost {
  /** Blocks at `depth`, every line as the core writes it there (a raw HTML line keeps its own column). */
  blocks(nodes: readonly Node[], depth?: number): ContentOutput
  inlines(nodes: readonly Node[]): ContentOutput
  plainText(nodes: readonly Node[]): string
  /** The attributes of an element for `node`, in core writer order, as pairs to put in `attributes` (C2-X-083). */
  attributes(node: Node, options?: { readonly block?: boolean, readonly bare?: boolean, readonly style?: string }): OutputAttribute[]
  nextId(prefix: string, writtenSuffixes?: readonly string[]): string
  readonly labels: Readonly<Record<string, string>>
  readonly profile: Profile
  readonly urlPolicy: UrlPolicy
  readonly mode: Mode
  readonly sourceLines: boolean
  /** C2-H-042: indentation level of the current block, in two-space units. */
  readonly blockDepth: number
  /** C2-X-082: the host writes the output inside the `<figure>` of the caption of the claimed fence. */
  readonly captioned: boolean
}

/** A renderer channel: one output node for an extension node (C2-X-034). */
export type RenderFunction = (node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost) => OutputNode

export interface ExtensionRenderer {
  /** The version of the extension this renderer handles. */
  readonly version: string
  /** C2-X-052: the interactive channel. */
  readonly render?: RenderFunction
  /** C2-X-052: explicitly registered self-contained output for static mode. */
  readonly buildTime?: RenderFunction
  /** C2-X-086: the host writes the `raw` output nodes of this renderer unchanged. False by default. */
  readonly trustedRaw?: boolean
}
