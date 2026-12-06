import { forEachSlot, SOURCE_ORDER, type DocumentNode, type Node, type TableCellNode, type TableNode,
  type TableRowNode } from './ast.ts'
import { validateTree } from './ast-validate.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import { CarveOptionError } from './options.ts'
import type { Profile } from './options.ts'

export type TableTarget = 'html' | 'markdown' | 'plain' | 'ansi'
export type TableField = 'caption-association' | 'caption-short' | 'group-partition' | 'row-order' | 'header-role'
  | 'cell-span' | 'attributes' | 'column-width' | 'cell-alignment' | 'cell-blocks' | 'header-association'
export type TableReason = 'omitted' | 'flattened' | 'conditional'

export interface TableFinding {
  code: 'table-field-degraded'
  path: string
  field: TableField
  reason: TableReason
}

export interface TablePreservationReport {
  assessment: 'table-structure-v2'
  target: TableTarget
  complete: false
  checked: readonly TableField[]
  unchecked: readonly string[]
  diagnostics: TableFinding[]
  totalDiagnostics: number
  truncated: boolean
  maxDiagnostics: number
}

export interface TablePreservationOptions {
  maxDiagnostics?: number
  strictPreservation?: boolean
  extensions?: readonly ExtensionDefinition[]
  profile?: Profile
}

export class CarvePreservationError extends Error {
  readonly report: TablePreservationReport
  constructor(report: TablePreservationReport) {
    super(`table structure loses ${report.totalDiagnostics} field(s) in ${report.target}`)
    this.name = 'CarvePreservationError'
    this.report = report
  }
}

const CHECKED: readonly TableField[] = ['caption-association', 'caption-short', 'group-partition', 'row-order',
  'header-role', 'cell-span', 'attributes', 'column-width', 'cell-alignment', 'cell-blocks', 'header-association']
const UNCHECKED = ['non-table-semantics', 'assets', 'renderer-extensions', 'host-processing'] as const
const TARGETS: readonly string[] = ['html', 'markdown', 'plain', 'ansi']

function markdownAlignments(table: TableNode): (TableCellNode['align'] | undefined)[] {
  const rows = table.children.flatMap(group => group.type === 'comment' ? [] : group.children.filter(row => row.type === 'table_row'))
  const first = rows[0]
  const header = first !== undefined && first.children.length > 0
    && first.children.every(cell => cell.header || cell.span !== undefined)
  const alignments = table.columns.map(column => column.resolvedAlign ?? column.align)
  if (header) return alignments
  for (const row of rows) {
    row.children.forEach((cell, index) => { alignments[index] ??= cell.align })
  }
  return alignments
}

interface Frame { node: Node, path: string }

class Assessment {
  private readonly diagnostics: TableFinding[] = []
  private count = 0
  private readonly target: TableTarget
  private readonly max: number
  private readonly declarations: DocumentNode['extensions']
  private readonly profile: Profile

  constructor(target: TableTarget, max: number, declarations: DocumentNode['extensions'], profile: Profile) {
    this.target = target
    this.max = max
    this.declarations = declarations
    this.profile = profile
  }

  private add(path: string, field: TableField, reason: TableReason): void {
    this.count++
    if (this.diagnostics.length < this.max) this.diagnostics.push({ code: 'table-field-degraded', path, field, reason })
  }

  private attrs(node: Node, path: string): void {
    if (node.attrs === undefined || this.target === 'html' && node.type !== 'table_column') return
    const reason = this.target === 'markdown' ? 'conditional' : 'omitted'
    if (node.attrs.id !== undefined) this.add(`${path}/attrs/id`, 'attributes', reason)
    node.attrs.classes?.forEach((_, index) => this.add(`${path}/attrs/classes/${index}`, 'attributes', reason))
    node.attrs.keyValues?.forEach((_, index) => this.add(`${path}/attrs/keyValues/${index}`, 'attributes', reason))
  }

  private cell(cell: TableCellNode, path: string, firstHeader: boolean, rowHead: boolean,
    columnAlign?: TableCellNode['align']): void {
    this.attrs(cell, path)
    if (this.target === 'html') return
    this.cellStructure(cell, path, firstHeader, rowHead, columnAlign)
    this.cellAssociations(cell, path)
  }

  private cellStructure(cell: TableCellNode, path: string, firstHeader: boolean, rowHead: boolean,
    columnAlign?: TableCellNode['align']): void {
    if ((cell.header || rowHead) && (this.target !== 'markdown' || !firstHeader)) this.add(path, 'header-role',
      this.target === 'markdown' ? 'conditional' : 'flattened')
    if ((cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1) this.add(path, 'cell-span', 'flattened')
    this.cellAlignment(cell, path, columnAlign)
    if (cell.children.length > 1 || cell.children.some(child => child.type !== 'cell_paragraph')) {
      this.add(path, 'cell-blocks', this.target === 'markdown' ? 'conditional' : 'flattened')
    }
  }

  private cellAlignment(cell: TableCellNode, path: string, columnAlign?: TableCellNode['align']): void {
    if (cell.align !== undefined && (this.target === 'markdown'
      ? cell.align !== columnAlign : cell.align !== 'left')) {
      this.add(path, 'cell-alignment', this.target === 'markdown' ? 'conditional' : 'omitted')
    }
  }

  private cellAssociations(cell: TableCellNode, path: string): void {
    if (cell.scope !== undefined) this.add(path, 'header-association', 'omitted')
    if (cell.headerIds !== undefined && cell.headerIds.length > 0) this.add(path, 'header-association', 'omitted')
  }

  private row(row: TableRowNode, path: string, firstHeader: boolean, rowHeadColumns: number,
    aligns: (TableCellNode['align'] | undefined)[]): void {
    this.attrs(row, path)
    row.children.forEach((cell, index) => {
      this.cell(cell, `${path}/children/${index}`, firstHeader, index < rowHeadColumns, aligns[index])
    })
  }

  private groups(table: TableNode, path: string): void {
    const groups = table.children.filter(node => node.type !== 'comment')
    const aligns = markdownAlignments(table)
    let rowsSeen = 0
    let headerSeen = false
    groups.forEach((group) => {
      const groupPath = `${path}/children/${table.children.indexOf(group)}`
      this.attrs(group, groupPath)
      if (this.target === 'html' && !group.children.some(child => child.type === 'table_row')) {
        this.add(groupPath, 'group-partition', 'omitted')
      } else if (this.target !== 'html' && (groups.length > 1 || group.type !== 'table_body')) {
        this.add(groupPath, 'group-partition', 'flattened')
      }
      for (const [rowIndex, row] of group.children.entries()) {
        if (row.type !== 'table_row') continue
        const fullHeader = row.children.length > 0 && row.children.every(cell => cell.header || cell.span !== undefined)
        const firstHeader = this.target === 'markdown' && rowsSeen === 0 && !headerSeen && fullHeader
        this.row(row, `${groupPath}/children/${rowIndex}`, firstHeader,
          group.type === 'table_body' ? group.rowHeadColumns ?? 0 : 0, aligns)
        if (firstHeader) headerSeen = true
        rowsSeen++
      }
    })
  }

  private table(table: TableNode, path: string): void {
    this.attrs(table, path)
    if (this.profile === 'comment' || this.profile === 'minimal') this.add(path, 'group-partition', 'flattened')
    if (table.caption !== undefined) {
      if (this.target !== 'html') this.add(`${path}/caption`, 'caption-association',
        this.target === 'markdown' ? 'conditional' : 'flattened')
      if (table.caption.short !== undefined) this.add(`${path}/caption/short`, 'caption-short', 'omitted')
    }
    table.columns.forEach((column, index) => {
      const columnPath = `${path}/columns/${index}`
      this.attrs(column, columnPath)
      if (column.width !== undefined && this.target !== 'html') this.add(columnPath, 'column-width',
        this.target === 'markdown' ? 'conditional' : 'omitted')
      if (column.align !== undefined && this.target !== 'html' && this.target !== 'markdown') {
        this.add(columnPath, 'cell-alignment', 'omitted')
      }
    })
    this.groups(table, path)
  }

  walk(tree: DocumentNode): TablePreservationReport {
    const stack: Frame[] = [{ node: tree, path: '' }]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current.node.type === 'table') this.table(current.node, current.path)
      const children: Frame[] = []
      forEachSlot(current.node, (nodes, step, single) => {
        nodes.forEach((node, index) => children.push({ node, path: `${current.path}/${step}${single ? '' : `/${index}`}` }))
      }, SOURCE_ORDER, this.declarations)
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]!)
    }
    return { assessment: 'table-structure-v2', target: this.target, complete: false, checked: CHECKED,
      unchecked: UNCHECKED, diagnostics: this.diagnostics, totalDiagnostics: this.count,
      truncated: this.count > this.diagnostics.length, maxDiagnostics: this.max }
  }
}

/** Assess the four target table matrix, keeping bounded detail and the full count (C2-T-074). */
export function assessTablePreservation(tree: DocumentNode, target: TableTarget,
  options: TablePreservationOptions = {}): TablePreservationReport {
  if (!TARGETS.includes(target)) throw new CarveOptionError('target', 'unsupported table target')
  const max = options.maxDiagnostics ?? 100
  if (!Number.isSafeInteger(max) || max < 0) throw new CarveOptionError('maxDiagnostics', 'not a count')
  if (options.strictPreservation !== undefined && typeof options.strictPreservation !== 'boolean') {
    throw new CarveOptionError('strictPreservation', 'not a boolean')
  }
  validateTree(tree, undefined, undefined, options.extensions ?? [])
  const report = new Assessment(target, max, tree.extensions, options.profile ?? 'full').walk(tree)
  if (options.strictPreservation === true && report.totalDiagnostics > 0) throw new CarvePreservationError(report)
  return report
}
