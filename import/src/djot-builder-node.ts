// The nodes assembled from djot.js events. Children stay in the event stream's order until the completed Doc is returned.
import type { Alignment, AstNode, Attributes, BulletListStyle, OrderedListStyle, Pos, SmartPunctuationType } from '@djot/djot'

interface NodeBase {
  attributes?: Attributes | undefined
  autoAttributes?: Attributes | undefined
  pos?: Pos | undefined
}

interface Children { children: BuilderNode[] }
type Branch<Tag extends AstNode['tag']> = NodeBase & Children & { tag: Tag }
type Leaf<Tag extends AstNode['tag']> = NodeBase & { tag: Tag }

export type ItemNode = Branch<'list_item' | 'definition_list_item'> |
  (Branch<'task_list_item'> & { checkbox: 'checked' | 'unchecked' })

export type BuilderNode =
  | (Branch<'doc'> & { references: Record<string, BuilderNode>, autoReferences: Record<string, BuilderNode>,
      footnotes: Record<string, BuilderNode> })
  | (Branch<'heading'> & { level: number })
  | (Branch<'link' | 'image'> & { destination?: string, reference?: string })
  | (Branch<'footnote'> & { label: string })
  | (Branch<'ordered_list'> & { style: OrderedListStyle, start?: number | undefined, tight: boolean })
  | (Branch<'bullet_list'> & { style: BulletListStyle, tight: boolean })
  | (Branch<'task_list'> & { tight: boolean })
  | ItemNode
  | (Branch<'row'> & { head: boolean })
  | (Branch<'cell'> & { head: boolean, align: Alignment })
  | Branch<'para' | 'section' | 'div' | 'block_quote' | 'emph' | 'strong' | 'span' | 'mark' |
      'superscript' | 'subscript' | 'delete' | 'insert' | 'double_quoted' | 'single_quoted' |
      'definition_list' | 'term' | 'definition' | 'table' | 'caption'>
  | (Leaf<'str'> & { text: string })
  | (Leaf<'footnote_reference' | 'verbatim' | 'display_math' | 'inline_math' | 'url' | 'email'> & { text: string })
  | (Leaf<'reference'> & { label: string, destination: string })
  | (Leaf<'raw_inline' | 'raw_block'> & { text: string, format: string })
  | (Leaf<'code_block'> & { text: string, lang?: string | undefined })
  | (Leaf<'smart_punctuation'> & { text: string, type: SmartPunctuationType })
  | (Leaf<'symb'> & { alias: string })
  | Leaf<'soft_break' | 'hard_break' | 'non_breaking_space' | 'thematic_break'>
