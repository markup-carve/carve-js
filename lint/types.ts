import { type HeadingNode, type Node } from '../src/ast.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type NodeLayout } from '../src/layout.ts'
import { type RuleId } from './catalog.ts'
import { type DataWalk } from './data-model.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { type HeadingIds } from '../src/options.ts'
import { type IncludeConfig, type IncludeResolver } from '../src/include-settings.ts'
import { type LintPlatform } from '../src/option-tables.ts'
import type { ResolvedTree } from '../src/api.ts'

export interface LintOptions {
  rules?: Partial<Record<RuleId, 'on' | 'off'>>
  platforms?: readonly LintPlatform[]
  /** C2-W-156: turns on the migration notices, the rules whose default is `upgrade`. */
  upgrade?: boolean
  /** C2-N-085: a resolver, or the `includes` option of a parse, through which the included files are linted too. */
  includes?: IncludeResolver | IncludeConfig | null
  extensions?: readonly ExtensionDefinition[]
  headingIds?: HeadingIds
}

export interface Line {
  text: string
  start: number
  end: number
  number: number
  path: string
  opaque: boolean
  paragraph: boolean
  paragraphLeaf: boolean
  /** Where the text of the line's leaf block starts, behind every container prefix. */
  content?: number
}

export interface LintContext {
  source: string
  bytes: Uint32Array
  chars: Uint32Array
  offsetLines: Uint32Array
  leafMask: Uint8Array
  lines: Line[]
  layouts: Map<string, NodeLayout>
  nodeTypes: Map<string, Node['type']>
  nodeRules: Map<Node['type'], Rule[]>
  options: LintOptions
  diagnostics: Diagnostic[]
  findingLines: number[]
  /** Source lines covered by blocks selected for the local incremental pass. */
  localLines?: Uint8Array
  /** Findings are emitted only for these top-level blocks; other visited blocks supply neighbor facts. */
  localBlocks?: ReadonlySet<number>
  /** The records of the data rules, filled during the visit when they are on. */
  dataWalk?: DataWalk
  /** The resolved tree of the parse, which the id records render (C2-W-150). */
  resolved?: ResolvedTree
  renderHtml?: () => string
  /** C2-W-146 checks every tag exposed by escaping the first one on a line. */
  allBareTags?: boolean
  state: {
    footnoteKeys: Map<string, string>
    attachedLines: Set<number>
    containerClosers: Set<number>
    usedFootnotes: Set<string>
    /** Every heading of the full visit and its pointer, which the snippet heading rule reads. */
    headings: { node: HeadingNode, path: string }[]
  }
  report: (id: RuleId, start: number, end: number, path: string, values?: Record<string, string>, message?: number) => void
}

export interface Rule {
  id: RuleId
  lines?: boolean
  nodes?: readonly Node['type'][]
  checkLine?: (line: Line, context: LintContext) => void
  checkNode?: (node: Node, path: string, context: LintContext) => void
}
