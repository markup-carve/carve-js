// What the corpus runner holds: the example and clause case fields whose stated result departs from its clause, and the
// field each refused tree is refused at. Every other gate a pin move can turn red has its own hold list here, judged by
// scripts/holds.ts.
import type { Holds } from './holds.ts'

/**
 * The fields of the examples and clause cases that this engine does not pass yet: a stated result that departs from its own
 * clause, or a ruling of the pin not yet implemented here, each with its ticket. The field must keep failing until it is
 * fixed, and every other field of the example is still checked.
 */
export const HELD: ReadonlyMap<string, { fields: readonly string[], fix: string }> =
  new Map<string, { fields: readonly string[], fix: string }>([
  ...['CC-9087', 'CC-9088', 'CC-9089'].map((id) =>
    [id, { fields: ['html'], fix: 'carve#8723, carve#8743: images behind notes and delimiters that stay open' }] as const),
  ['CC-9192', { fields: ['diagnostics:carrier-attribute-dropped', 'diagnosticsOrdered'],
    fix: 'carve-js#6847: maxLosses drops the report of a paragraph attribute before that of a snippet copy' }],
  ['CC-9308', { fields: ['diagnostics:field-unspellable'],
    fix: 'carve-js#6847: one of the texts behind a line comment of a cell has no report' }],
  ...['CC-9379', 'CC-9435'].map((id) =>
    [id, { fields: ['diagnosticsComplete', 'diagnosticsOrdered'], fix: 'carve-js#6847: a kept node is reported as lost' }] as const),
  ...['CC-9340', 'CC-9341', 'CC-9402', 'CC-9404', 'CC-9405', 'CC-9406'].map((id) =>
    [id, { fields: ['carve'], fix: 'carve#8736: a span beside a loss keeps too few escapes' }] as const),
  ['CC-9401', { fields: ['carve', 'diagnosticsComplete', 'diagnosticsOrdered'],
    fix: 'carve#8736: a span beside a loss keeps too few escapes' }],
  ['CC-9403', { fields: ['carve', 'diagnosticsComplete'], fix: 'carve#8736: a span beside a loss keeps too few escapes' }],
  ...['CC-9344', 'CC-9345', 'CC-9407', 'CC-9408'].map((id) =>
    [id, { fields: ['carve'], fix: 'carve#8736: a no-break space at a line end is written as an escape' }] as const),
  ['CC-8780', { fields: ['diagnosticsComplete', 'diagnosticsOrdered'],
    fix: 'carve#8935: C2-W-167 reports the declaration beside the root data, as CC-9624 states; the pin is older' }],
  ['CC-9390', { fields: ['carve'], fix: 'carve#8736: a percent comment in a span takes the longer spelling' }],
])

/** The field each refused tree is refused at: the field its clauses decide. */
export const REFUSED_AT: ReadonlyMap<string, string> = new Map([
  ['major-version', '/astVersion'], ['earlier-major-version', '/astVersion'], ['identity-declaration', '/extensions'],
  ['duplicate-node-id', '/children/1/id'], ['empty-node-id', '/children/0/id'], ['version-leading-zero', '/astVersion'],
  ['unknown-required-extension', '/extensions/0'],
  ['unknown-core-field', '/children/0/color'], ['unknown-core-field-nested', '/children/0/children/0/style'],
  ['unknown-core-type', '/children/0'], ['retired-type-figure', '/children/0'],
  ['extension-without-fallback', '/children/0/children/0/fallback'], ['extension-without-version', '/children/0/version'],
  ['declaration-without-version', '/extensions/0/version'], ['task-unknown-field', '/children/0/children/0/task/due'],
  ['marker-unknown-field', '/children/0/marker/color'], ['payload-unknown-field', '/children/0/children/0/payload/0/encoding'],
  ['manifest-unknown-field', '/resources/0/owner'], ['root-without-type', '/type'], ['root-without-children', '/children'],
  ['root-without-version', '/astVersion'], ['root-not-document', '/type'], ['schema-failure', '/children/0/level'],
  ['position-below-one', '/children/0/pos/startColumn'], ['envelope-version-differs', '/document/astVersion'],
  ['block-depth', '/children/0/children/0'], ['inline-depth', '/children/0/children/0'],
  ['data-undeclared', '/children/0/data/org.example.flag'], ['data-holds-node', '/children/0/data/org.example.flag'],
  ['caption-on-plain-paragraph', '/children/0/caption'], ['marker-start-one', '/children/0/marker/start'],
  ['include-range-order', '/children/0/options/lines'], ['include-region-shape', '/children/0/options/region'],
  ['role-image-text', '/children/0/children'], ['role-math-inline', '/children/0/children'],
  ['include-children-without-file', '/children/0/file'], ['duplicate-attribute-key', '/children/0/attrs/keyValues'],
  ['duplicate-extension-declaration', '/extensions/1/name'], ['head-rows-field', '/children/0/children/0/headRows'],
  ['attribute-key-not-a-key', '/children/0/attrs/keyValues/0/0'],
  ['math-number-without-prefix', '/children/0/children/0/number'], ['math-prefix-inline', '/children/0/children/0/numberPrefix'],
  ['table-group-order', '/children/0/children/1'], ['default-citation-mode', '/children/0/children/0/children/0/mode'],
  ['default-autolink-text', '/children/0/children/0/text'], ['default-empty-attrs', '/children/0/attrs'],
  ['ordered-marker-without-style', '/children/0/marker/style'],
  ['smart-punctuation-without-glyph', '/children/0/children/0/glyph'],
  ['smart-punctuation-other-glyph', '/children/0/children/0/glyph'], ['include-caption-without-code', '/children/0/caption'],
  ['table-cell-empty', '/children/0/children/0/children/0/children/0/children'],
  ['cell-paragraph-beside-block', '/children/0/children/0/children/0/children/0/children/0'],
  ['extension-source-name-raw-fence', '/children/0/source/name'],
  ['unqualified-inline-extension-fallback', '/children/0/children/0/fallback'],
  ['smart-punctuation-other-source', '/children/0/children/0/source'], ['marker-start-out-of-range', '/children/0/marker/start'],
  ['extension-in-fallback', '/children/0/children/0/fallback/0/children/1'],
  ['extension-undeclared', '/children/0/name'], ['extension-version-differs', '/children/0/version'],
  ['default-empty-props', '/children/0/props'], ['default-empty-resource-ids', '/children/0/resourceIds'],
  ['marker-of-both-kinds', '/children/0/marker/style'], ['metadata-unknown-field', '/metadata/unknown'],
  ['node-without-type', '/type'], ['unknown-root-field', '/extra'], ['member-as-root-block', '/children/0'],
  ['definition-in-quote', '/children/0/children/0'], ['table-source-widths-in-semantic-tree', '/children/0/separatorWidths'],
  ['cell-count-zero', '/children/0/children/0/children/0/children/0/colspan'],
  ['rowspan-past-group', '/children/0/children/0/children/0/children/0/rowspan'],
  ['annotation-id-repeated-across-nodes', '/children/0/data/carve.annotation/ids/0'], ['envelope-extra-field', '/extra'],
  ['decorative-image-with-alt', '/children/0/children/0'], ['bibliography-unknown-key', '/children/1/metadata/bibliography/unknown'],
  ['typed-metadata-wrong-value', '/metadata/fields/n/value'], ['namespace-not-declared', '/children/0/data/carve.source'],
  ['empty-importer-version', '/children/0/data/carve.source/importer/version'],
  ['named-styles-on-paragraph', '/children/0/data/carve.style'], ['qualified-extension-without-declaration', '/children/0/name'],
  ['extension-payload-empty-format', '/children/0/payload/0/format'], ['qualified-extension-missing-fallback', '/children/0/fallback'],
  ['extension-source-missing-body', '/children/0/source/body'], ['extension-slot-not-declared', '/children/0/slots/legend'],
  ['unqualified-extension-depth-33', `/children/0${'/children/0'.repeat(33)}`],
  ['image-decorative-false-without-alt', '/children/0/children/0'],
  ['snippet-definition-id', '/children/0'], ['snippet-definition-empty', '/children/0'],
  ['snippet-use-mode-mismatch', '/children/0/children/0'],
  ['snippet-use-inline-mode-in-blocks', '/children/0/children/0'],
  ['limit-metadata-depth-65', '/metadata/fields/deep'],
  ['limit-metadata-fields-257', '/metadata/fields/f256'],
  ['limit-extension-payload-bytes-8388609', '/children/0/payload'],
  ['limit-extension-resource-references-4097', '/children/0'],
])

/**
 * The rows of the pinned lint catalog this engine does not register or does not pass the catalog check of yet, each with
 * its ticket; one that passes is a stale hold.
 */
export const HELD_RULES: Holds = new Map()

/** The supplied trees of trees/nodes.json the reader still refuses, each with its ticket; one that is accepted is a stale hold. */
export const HELD_SUPPLIED: Holds = new Map()

/** The refused trees the reader does not refuse at their `REFUSED_AT` field yet, each with its ticket. */
export const HELD_REFUSED: Holds = new Map()

/** The example inputs the planned writer (C2-W-010, C2-W-089 in test/writer-plan.test.ts) does not pass yet, each with its ticket. */
export const WRITER_PLAN_HELD: Holds = new Map([
  ['CC-8335', 'C2-W-146: the plan parses to check the escape of a lint mark in a text (carve#8355)'],
  ['CC-8449', 'C2-W-088: the repair path braces a definition-like strong that the plan writes as pinned (carve-rs#6143)'],
  ['CC-8511', 'C2-W-088: the repair path braces a definition-like strong that the plan writes as pinned (carve-rs#6143)'],
  ['CC-8512', 'C2-W-088: the repair path braces a definition-like strong that the plan writes as pinned (carve-rs#6143)'],
  ['CC-8708', 'C2-W-089: the plan parses to check the source of a link text of a quoted bracket (carve#8560)'],
  ['CC-8932', 'C2-W-097: the repair path leaves a bracket of an alt text bare that the plan escapes as pinned (carve#8690)'],
  ['CC-9078', 'C2-W-097: the plan parses to check the backslash of a lone closing bracket of alt text (carve#8700)'],
  ['CC-9079', 'C2-W-097: the plan parses to check that paired brackets of alt text stay bare (carve#8700)'],
  ['CC-9593', 'C2-W-097: the plan parses to check that paired brackets of alt text in a note stay bare (carve#8980)'],
])
