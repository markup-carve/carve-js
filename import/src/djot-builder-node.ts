// Complete nodes assembled from Djot events. Each child slot has the same category as djot.js's AST.
import type { Alignment, AstNode, Attributes, BulletListStyle, OrderedListStyle, Pos, SmartPunctuationType,
} from '@markup-carve/djot-importer'

interface NodeBase {
  attributes?: Attributes | undefined
  autoAttributes?: Attributes | undefined
  pos?: Pos | undefined
}

interface Branch<Tag extends string, Child> extends NodeBase { tag: Tag, children: Child[] }
type Leaf<Tag extends string> = NodeBase & { tag: Tag }

export type InlineNode =
  | (Leaf<'str'> & { text: string })
  | (Leaf<'footnote_reference' | 'verbatim' | 'display_math' | 'inline_math' | 'url' | 'email'> & { text: string })
  | (Leaf<'raw_inline'> & { text: string, format: string })
  | (Leaf<'smart_punctuation'> & { text: string, type: SmartPunctuationType })
  | (Leaf<'symb'> & { alias: string })
  | Leaf<'soft_break' | 'hard_break' | 'non_breaking_space'>
  | (Branch<'link' | 'image', InlineNode> & { destination?: string, reference?: string })
  | Branch<'emph' | 'strong' | 'span' | 'mark' | 'superscript' | 'subscript' | 'delete' |
      'insert' | 'double_quoted' | 'single_quoted', InlineNode>

export type CaptionNode = Branch<'caption', InlineNode>
export type CellNode = Branch<'cell', InlineNode> & { head: boolean, align: Alignment }
export type RowNode = Branch<'row', CellNode> & { head: boolean }
export type ReferenceNode = Leaf<'reference'> & { label: string, destination: string }
export type FootnoteNode = Branch<'footnote', BlockNode> & { label: string }
export type ItemNode =
  | Branch<'list_item', BlockNode>
  | (Branch<'task_list_item', BlockNode> & { checkbox: 'checked' | 'unchecked' })
  | (NodeBase & { tag: 'definition_list_item', children: [Branch<'term', InlineNode>, Branch<'definition', BlockNode>] })

export type BlockNode =
  | Branch<'para', InlineNode>
  | (Branch<'heading', InlineNode> & { level: number })
  | Branch<'section' | 'div' | 'block_quote', BlockNode>
  | (Branch<'ordered_list', Extract<ItemNode, { tag: 'list_item' }>> & { style: OrderedListStyle,
      start?: number | undefined, tight: boolean })
  | (Branch<'bullet_list', Extract<ItemNode, { tag: 'list_item' }>> & { style: BulletListStyle, tight: boolean })
  | (Branch<'task_list', Extract<ItemNode, { tag: 'task_list_item' }>> & { tight: boolean })
  | Branch<'definition_list', Extract<ItemNode, { tag: 'definition_list_item' }>>
  | (NodeBase & { tag: 'table', children: [CaptionNode, ...RowNode[]] })
  | (Leaf<'code_block'> & { text: string, lang?: string | undefined })
  | (Leaf<'raw_block'> & { text: string, format: string })
  | Leaf<'thematic_break'>

export type DocNode = Branch<'doc', BlockNode> & { references: Record<string, ReferenceNode>,
  autoReferences: Record<string, ReferenceNode>, footnotes: Record<string, FootnoteNode> }

export type BuilderNode = DocNode | BlockNode | InlineNode | ItemNode | CaptionNode | CellNode | RowNode |
  ReferenceNode | FootnoteNode | Branch<'term', InlineNode> | Branch<'definition', BlockNode>

type StripBuilderBase<T> = T extends readonly object[] ? { [Index in keyof T]: StripBuilderBase<T[Index]> } :
  T extends object ? { [Key in keyof T as Key extends keyof NodeBase ? never : Key]:
      StripBuilderBase<T[Key]> | ({} extends Pick<T, Key> ? undefined : never) } : T
type AssertTrue<Value extends true> = Value
/** Djot type changes must be reflected in the event builder before the adapter compiles. */
export type DjotNodeCompatibility = AssertTrue<
  StripBuilderBase<BuilderNode> extends StripBuilderBase<AstNode> ? true : false
>
export type DjotTagCoverage = AssertTrue<Exclude<AstNode['tag'], BuilderNode['tag']> extends never ? true : false>
