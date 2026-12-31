import { type ExpandedHeadings } from './expanded-headings.ts'
import type { Line } from '../src/lint-source.ts'
export type { Line } from '../src/lint-source.ts'
import { type HeadingNode, type Node } from '../src/ast.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type NodeLayout } from '../src/layout.ts'
import { type JoinedText } from '../src/joined-text.ts'
import { type RuleId } from './catalog.ts'
import { type DataWalk } from './data-model.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { type HeadingIds } from '../src/options.ts'
import { type IncludeConfig, type IncludeResolver } from '../src/include-settings.ts'
import { type LintPlatform } from '../src/option-tables.ts'
import { type ResolvedTree } from '../src/api.ts'
import { type ContentLines } from '../src/content-lines.ts'

/** C2-T-024: the findings of a lint run, and the number of include failures its cap held back. */
export interface LintResult {
  diagnostics: Diagnostic[]
  suppressedDiagnostics: number
}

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

export interface Control {
  kind: 'disable-line' | 'disable-next-line' | 'disable' | 'enable'
  ids: string[]
}

export interface ColonContainer { width: number, line: number, column: number, kind: string, start: number }

/** A bare colon run of another width than the innermost open container: that one, the narrowest outer one, and its own closer. */
export interface ColonRun { open: ColonContainer[], ownCloser: boolean }

/** What lint reads from the source before a claim can drop, move or repeat it. Plain values only: a node would keep the tree alive. */
export interface AuthoredFacts {
  /** By line number. */
  colonRuns: ReadonlyMap<number, ColonRun>
  containerClosers: ReadonlySet<number>
  /** By line number. */
  controls: Control[][]
}

export interface LintContext {
  /** Set where an extension can claim a node of the source. */
  authored?: AuthoredFacts
  frontmatterOpens?: boolean
  source: string
  bytes: Uint32Array
  chars: Uint32Array
  offsetLines: Uint32Array
  leafMask: Uint8Array
  lines: Line[]
  layouts: Map<string, NodeLayout>
  /** The source pieces of the text that continuation rows joined, by its node. */
  joined?: JoinedText
  /** How the block pass read the lines of each content. */
  contentLines?: ContentLines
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
  /** The headings and references as the render resolves them, where a heading holds a snippet use. */
  expanded?: ExpandedHeadings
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
