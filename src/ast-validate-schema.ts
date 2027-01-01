// The node table of the tree document (C2-A-167): the fields, content and enums of each node type, and the caps of
// the walk.
import { MAX_DEPTH } from './state.ts'
import { DEPTH_CAP, SMART_KIND_NAMES } from './inline-tables.ts'

// C2-A-171: the deepest tree the parser makes. A list and its item are two nodes per level of the
// block cap, a table, a figure group and a caption add their member nodes above a leaf, and each inline
// content nests to its own cap below it.
export const MAX_TREE_DEPTH = 2 * MAX_DEPTH + DEPTH_CAP + 16

export const BLOCKS = [
  'admonition', 'block_extension', 'block_quote', 'code_block', 'comment', 'definition_list', 'directive', 'div',
  'figure_group', 'heading', 'include', 'leaf_extension', 'line_block', 'list', 'paragraph', 'raw_block', 'section', 'snippet_use', 'table',
  'thematic_break',
]
export const INLINES = [
  'abbreviation', 'autolink', 'caption_number', 'citation_group', 'code', 'comment', 'critic_comment', 'delete', 'emphasis',
  'footnote_ref', 'hard_break', 'highlight', 'image', 'inline_extension', 'inline_footnote', 'insert', 'link',
  'literal_inline', 'math', 'mention', 'non_breaking_space', 'raw_inline', 'ruby', 'small_caps', 'smart_punctuation',
  'snippet_use', 'soft_break', 'span', 'strike', 'strong', 'subscript', 'superscript', 'symbol', 'tag', 'text', 'underline',
  'xref',
]
const TABLE_GROUPS = ['table_head', 'table_body', 'table_foot']
export const DOCUMENT_CHILDREN = [
  ...BLOCKS, 'footnote', 'link_reference_definition', 'abbreviation_def', 'snippet_definition', 'citation_definition', 'frontmatter',
]
export const COMMON = ['type', 'id', 'attrs', 'data', 'pos', 'segments', 'metadata', 'dir', 'lang']
// C2-A-027, C2-A-221: a common field holds only as far as the schema definition allows; a snippet use has no attrs, metadata, dir or lang.
const COMMON_OF = new Map<string, readonly string[]>([['snippet_use', ['type', 'id', 'data', 'pos', 'segments']]])

/** What the `children` of a node type hold: `blocks`, `inlines`, `none`, or the member types by name. */
export type Content = 'blocks' | 'inlines' | 'none' | readonly string[]

/** The row of one node type in the table of C2-A-050: its children, its required and its optional fields. */
export type Rule = readonly [Content, readonly string[], readonly string[]]

const REFERENCE = ['key', 'namespace']
const EXTENSION = ['props', 'slots', 'payload', 'resourceIds', 'source']

export const RULES = new Map<string, Rule>([
  ['abbreviation', ['none', REFERENCE, ['expansion']]],
  ['abbreviation_def', ['none', ['expansion', ...REFERENCE], []]],
  ['admonition', ['blocks', ['kind'], ['title', 'groupLabel']]],
  ['autolink', ['none', ['href'], ['text']]],
  ['block_extension', ['blocks', ['name', 'version', 'fallback'], EXTENSION]],
  ['block_quote', ['blocks', [], ['caption']]],
  ['caption', ['blocks', [], ['short']]],
  ['caption_number', ['none', [], ['n']]],
  ['cell_paragraph', ['inlines', [], []]],
  ['citation', [
    'none', ['key', 'namespace'], ['prefix', 'locator', 'suffix', 'mode', 'number', 'useIndex'],
  ]],
  ['citation_definition', ['inlines', REFERENCE, []]],
  ['citation_group', [['citation'], ['raw'], []]],
  ['code', ['none', ['value'], []]],
  ['code_block', ['none', ['value'], ['syntax', 'title', 'groupLabel', 'caption']]],
  ['comment', ['none', ['form', 'value'], []]],
  ['critic_comment', ['none', ['value'], []]],
  ['definition_description', ['blocks', [], []]],
  ['definition_list', [['definition_term', 'definition_description', 'comment'], [], []]],
  ['definition_term', ['inlines', [], []]],
  ['delete', ['inlines', [], []]],
  ['directive', ['blocks', ['kind'], ['title', 'groupLabel', 'tocTarget']]],
  ['div', ['blocks', [], ['title', 'groupLabel']]],
  ['document', [DOCUMENT_CHILDREN, ['astVersion'], ['srcByteLength', 'extensions', 'stages', 'resources']]],
  ['emphasis', ['inlines', [], []]],
  ['figure_group', ['blocks', [], ['caption']]],
  ['footnote', ['blocks', REFERENCE, []]],
  ['footnote_ref', ['none', REFERENCE, ['number']]],
  ['frontmatter', ['none', ['format', 'value'], []]],
  ['hard_break', ['none', [], []]],
  ['heading', ['inlines', ['level'], ['generatedId']]],
  ['highlight', ['inlines', [], []]],
  ['image', ['none', [], [
    'src', 'alt', 'decorative', 'tooltip', 'targetKind', 'key', 'namespace', 'resourceId', 'refForm', 'longDescription',
  ]]],
  ['include', ['none', ['path'], ['section', 'options', 'invalid', 'file', 'caption']]],
  ['inline_extension', ['inlines', ['name'], [...EXTENSION, 'version', 'fallback']]],
  ['leaf_extension', ['inlines', ['name'], []]],
  ['inline_footnote', ['inlines', [], ['number']]],
  ['insert', ['inlines', [], []]],
  ['line', ['inlines', [], []]],
  ['line_block', [['line', 'comment'], [], []]],
  ['link', ['inlines', [], ['href', 'tooltip', 'targetKind', 'key', 'namespace', 'refForm']]],
  ['link_reference_definition', ['none', ['href', ...REFERENCE], ['tooltip']]],
  ['list', [['list_item'], ['marker', 'spacing'], []]],
  ['list_item', ['blocks', [], ['task']]],
  ['literal_inline', ['none', ['value'], []]],
  ['math', ['none', ['display', 'value'], ['number', 'numberPrefix']]],
  ['mention', ['none', ['target', 'kind'], ['label']]],
  ['non_breaking_space', ['none', [], []]],
  ['paragraph', ['inlines', [], ['role', 'caption']]],
  ['raw_block', ['none', ['format', 'value'], []]],
  ['raw_inline', ['none', ['format', 'value'], []]],
  ['ruby', ['none', ['pairs'], []]],
  ['ruby_pair', ['none', ['base', 'annotation'], []]],
  ['section', ['blocks', [], ['level']]],
  ['small_caps', ['inlines', [], []]],
  ['smart_punctuation', ['none', ['kind', 'source', 'glyph'], []]],
  ['snippet_definition', ['inlines', ['name'], []]],
  ['snippet_use', ['none', ['name', 'mode'], []]],
  ['soft_break', ['none', [], []]],
  ['span', ['inlines', [], []]],
  ['strike', ['inlines', [], []]],
  ['strong', ['inlines', [], []]],
  ['subscript', ['inlines', [], []]],
  ['superscript', ['inlines', [], []]],
  ['symbol', ['none', ['name'], []]],
  ['table', [[...TABLE_GROUPS, 'comment'], ['columns'], ['caption']]],
  ['table_body', [['table_row', 'comment'], [], ['rowHeadColumns']]],
  ['table_cell', [[...BLOCKS, 'cell_paragraph'], ['header'], ['span', 'colspan', 'rowspan', 'align', 'valign', 'scope', 'headerIds']]],
  ['table_column', ['none', [], ['align', 'valign', 'width', 'resolvedAlign', 'resolvedValign']]],
  ['table_foot', [['table_row', 'comment'], [], []]],
  ['table_head', [['table_row', 'comment'], [], []]],
  ['table_row', [['table_cell'], [], []]],
  ['tag', ['none', ['name'], []]],
  ['text', ['none', ['value'], []]],
  ['thematic_break', ['none', [], []]],
  ['underline', ['inlines', [], []]],
  ['xref', ['none', REFERENCE, ['href', 'display']]],
])

const STRINGS = [
  'key', 'namespace', 'expansion', 'kind', 'groupLabel', 'href', 'text', 'name', 'version', 'raw', 'syntax', 'form',
  'tocTarget', 'generatedId', 'src', 'alt', 'tooltip', 'targetKind', 'resourceId', 'path', 'section', 'spacing',
  'numberPrefix', 'target', 'label', 'format', 'glyph', 'source', 'span', 'align', 'valign', 'resolvedAlign',
  'resolvedValign', 'mode', 'value', 'astVersion', 'lang', 'refForm', 'role', 'scope', 'file',
]
const INTEGERS = ['n', 'number', 'level', 'rowHeadColumns', 'colspan', 'rowspan', 'srcByteLength']
const BOOLEANS = ['display', 'header', 'decorative', 'useIndex']
export const INLINE_SLOTS = ['short', 'prefix', 'suffix', 'base', 'annotation']
export const POSITION_FIELDS = ['startLine', 'endLine', 'startColumn', 'endColumn', 'startOffset', 'endOffset']

// The values of the fields that take one of a fixed set, by node type and field; `*` is every type.
const ENUMS = new Map<string, readonly string[]>([
  ['*.dir', ['ltr', 'rtl', 'auto']],
  ['comment.form', ['block', 'line', 'braced']],
  ['link.refForm', ['full', 'collapsed', 'shortcut']],
  ['image.refForm', ['full', 'collapsed', 'shortcut']],
  ['xref.display', ['number', 'page', 'title', 'full']],
  ['paragraph.role', ['image', 'math']],
  ['citation.mode', ['normal', 'author-in-text', 'suppress-author']],
  ['snippet_use.mode', ['inline', 'block']],
  ['table_cell.scope', ['row', 'col', 'rowgroup', 'colgroup']],
  ['list.spacing', ['tight', 'loose']],
  ['table_cell.span', ['rowspan', 'colspan']],
  ['table_cell.align', ['left', 'right', 'center']],
  ['table_column.align', ['left', 'right', 'center']],
  ['table_column.resolvedAlign', ['left', 'right', 'center']],
  ['table_column.resolvedValign', ['top', 'middle', 'bottom', 'baseline']],
  ['table_cell.valign', ['top', 'middle', 'bottom', 'baseline']],
  ['table_column.valign', ['top', 'middle', 'bottom', 'baseline']],
  ['smart_punctuation.kind', SMART_KIND_NAMES],
  ['link.targetKind', ['url', 'wiki', 'doc', 'xref']],
  ['image.targetKind', ['url', 'wiki', 'doc', 'xref']],
  ['directive.tocTarget', ['headings', 'figures', 'tables', 'listings']],
  ['directive.kind', ['bibliography', 'footnotes', 'glossary', 'index', 'references', 'toc']],
  ['admonition.kind', ['note', 'tip', 'warning', 'danger', 'info', 'success', 'example', 'quote']],
  ['*.namespace', ['link', 'footnote', 'citation', 'abbr', 'heading']],
  // C2-A-077 to C2-A-079, C2-A-103, C2-A-117, C2-A-121: the namespace of each reference and definition.
  ['link.namespace', ['link']],
  ['image.namespace', ['link']],
  ['link_reference_definition.namespace', ['link']],
  ['footnote_ref.namespace', ['footnote']],
  ['footnote.namespace', ['footnote']],
  ['abbreviation.namespace', ['abbr']],
  ['abbreviation_def.namespace', ['abbr']],
  ['citation.namespace', ['citation']],
  ['citation_definition.namespace', ['citation']],
])
export const STAGES = ['includeExpansion', 'referenceResolution', 'tableAlignment']
export const STRING_SET: ReadonlySet<string> = new Set(STRINGS)
export const INTEGER_SET: ReadonlySet<string> = new Set(INTEGERS)
export const BOOLEAN_SET: ReadonlySet<string> = new Set(BOOLEANS)
export const BLOCKS_CORE = BLOCKS.filter((type) => type !== 'block_extension')
export const INLINES_CORE = INLINES.filter((type) => type !== 'inline_extension')
// The enum values by field, then by node type or `*`, so a check builds no key.
export const ENUMS_BY_FIELD = new Map<string, Map<string, readonly string[]>>()
for (const [key, values] of ENUMS) {
  const dot = key.indexOf('.')
  const field = key.slice(dot + 1)
  const types = ENUMS_BY_FIELD.get(field) ?? new Map<string, readonly string[]>()
  types.set(key.slice(0, dot), values)
  ENUMS_BY_FIELD.set(field, types)
}
const ALLOWED_SETS = new WeakMap<readonly string[], ReadonlySet<string>>()

export function allows(allowed: readonly string[], type: string): boolean {
  let set = ALLOWED_SETS.get(allowed)
  if (set === undefined) {
    set = new Set(allowed)
    ALLOWED_SETS.set(allowed, set)
  }
  return set.has(type)
}

const RULE_FIELDS = new WeakMap<Rule, ReadonlySet<string>>()

export function ruleFields(rule: Rule, type: string): ReadonlySet<string> {
  let fields = RULE_FIELDS.get(rule)
  if (fields === undefined) {
    fields = new Set([...(COMMON_OF.get(type) ?? COMMON), ...rule[1], ...rule[2]])
    RULE_FIELDS.set(rule, fields)
  }
  return fields
}
// C2-N-017: an include holds children once it is expanded, and none before.
export const OPTIONAL_CONTENT = new Map<string, Content>([['include', DOCUMENT_CHILDREN]])
export const ORDERED_STYLES = ['1', 'a', 'A', 'i', 'I']

/** The node table and the field kinds, which scripts/generate-ast-nodes.ts writes the node interfaces from. */
export const NODE_TABLE = { BLOCKS, INLINES, RULES, STRINGS, INTEGERS, BOOLEANS, INLINE_SLOTS, ENUMS, STAGES, OPTIONAL_CONTENT }
