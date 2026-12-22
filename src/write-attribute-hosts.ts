import type { Node } from './ast.ts'

// C2-I-036: the hosts of an attribute block; a node of any other type behind a block is left to the repair.
export const HOSTS: ReadonlySet<Node['type']> = new Set([
  'span', 'link', 'image', 'autolink', 'code', 'literal_inline', 'math', 'footnote_ref', 'inline_footnote', 'symbol',
  'inline_extension', 'emphasis', 'strong', 'delete', 'insert', 'highlight', 'superscript', 'subscript', 'critic_comment',
])
