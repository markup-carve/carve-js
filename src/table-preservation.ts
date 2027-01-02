import { CarveError } from './error.ts'
import { DEFINITION_TYPES, forEachSlot, SOURCE_ORDER, type DocumentNode, type Node, type ReadonlyDocumentNode, type TableCellNode,
  type TableColumnNode, type TableNode, type TableRowNode, treeForReader } from './ast.ts'
import { validateTree } from './ast-validate.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import { CarveOptionError } from './options.ts'
import { readOptions, type Profile, type RenderOptions, type UrlPolicy } from './options.ts'
import { isAuthoredAttributeOmitted } from './carrier-names.ts'
import { isAuthoredAttributeValueFiltered, keyValue } from './html-attributes.ts'
import { checkExportOptions } from './export/common.ts'
import { type PlacedCell, type PlacedTable, placeTable } from './export/table-slots.ts'
import { headMarks } from './resolve-columns.ts'
import { MarkedTableGrid } from './table-grid.ts'
import type { AnsiExportOptions, ExportOptions, MarkdownExportOptions, PlainTextExportOptions } from './export/index.ts'

export type TableTarget = 'html' | 'markdown' | 'plain' | 'ansi'
export type TableField = 'caption-association' | 'caption-short' | 'group-partition' | 'row-order' | 'header-role'
  | 'cell-span' | 'attributes' | 'column-width' | 'cell-alignment' | 'cell-blocks' | 'header-association'
export type TableReason = 'omitted' | 'flattened' | 'conditional'
/** C2-T-074: what the assessment leaves out. */
export type TableUncheckedField = typeof UNCHECKED[number]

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
  unchecked: readonly TableUncheckedField[]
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
  sourceLines?: boolean
  urlPolicy?: UrlPolicy
}

export type TableAssessmentOptions = Pick<TablePreservationOptions, 'maxDiagnostics' | 'strictPreservation'>
export type TableTargetOptions<T extends TableTarget> = [T] extends ['html'] ? TableAssessmentOptions & RenderOptions
  : [T] extends ['markdown'] ? TableAssessmentOptions & MarkdownExportOptions
    : [T] extends ['ansi'] ? TableAssessmentOptions & AnsiExportOptions
      : [T] extends ['plain'] ? TableAssessmentOptions & PlainTextExportOptions : TableAssessmentOptions & ExportOptions

export class CarvePreservationError extends CarveError {
  override readonly name = 'CarvePreservationError'
  readonly report: TablePreservationReport
  constructor(report: TablePreservationReport) {
    super(`table structure loses ${report.totalDiagnostics} field(s) in ${report.target}`)
    this.report = report
  }
}

const CHECKED: readonly TableField[] = ['caption-association', 'caption-short', 'group-partition', 'row-order',
  'header-role', 'cell-span', 'attributes', 'column-width', 'cell-alignment', 'cell-blocks', 'header-association']
const UNCHECKED = ['non-table-semantics', 'assets', 'renderer-extensions', 'host-processing'] as const
const TARGETS: readonly string[] = ['html', 'markdown', 'plain', 'ansi']
const TABLE_KEYS = new Set(['aligns', 'valigns', 'widths', 'header-rows', 'footer-rows', 'body-rows',
  'body-header-rows', 'body-header-cols'])

function visibleCaptionBlock(node: Node): boolean {
  if (node.type === 'comment' || node.type === 'frontmatter' || DEFINITION_TYPES.includes(node.type)) return false
  if (node.type !== 'paragraph') return true
  const children = node.children
  return children.length > 0 && (!children.some(child => child.type === 'comment')
    || children.some(child => child.type !== 'comment' && child.type !== 'soft_break' && child.type !== 'hard_break')
  )
}

function bareCaptionImage(node: Node): boolean {
  if (node.type !== 'paragraph' || node.role !== 'image' || node.dir !== undefined) return false
  return node.children.some(child => child.type === 'image' && (child.key === undefined || child.src !== undefined))
}

function spanReplaced(count: number | undefined, value: string): boolean {
  return count === undefined || count <= 1 || value !== String(count)
}

function cellStructural(node: Node, key: string, value: string, rowHead: boolean, inHead: boolean): boolean {
  if (node.type !== 'table_cell') return false
  if (key === 'colspan') return spanReplaced(node.colspan, value)
  if (key === 'rowspan') return spanReplaced(node.rowspan, value)
  if (key === 'scope') {
    const written = node.header || rowHead ? node.scope ?? (inHead ? 'col' : 'row') : node.scope
    return written !== undefined && value !== written
  }
  return key === 'headers' && node.headerIds !== undefined && value !== node.headerIds.join(' ')
}

function htmlOmits(node: Node, name: string, value: string, rowHead: boolean, inHead: boolean,
  sourceLines: boolean): boolean {
  const key = name.toLowerCase()
  if (key === 'lang' && node.lang !== undefined) return keyValue('lang', value) !== keyValue('lang', node.lang)
  if (key === 'dir' && node.dir !== undefined) return value !== node.dir
  return node.type === 'table_column' || node.type === 'table' && TABLE_KEYS.has(key)
    || cellStructural(node, key, value, rowHead, inHead)
    || key === 'data-source-line' && sourceLines && node.pos !== undefined
      && node.type !== 'table_cell'
    || isAuthoredAttributeOmitted(key)
}

function markdownAlignments(table: TableNode, placed: PlacedTable): (TableCellNode['align'] | undefined)[] {
  const first = placed.rows[0]?.row
  const header = first !== undefined && first.children.length > 0
    && first.children.every(cell => cell.header || cell.span !== undefined)
  const fromHead = headMarks(table, 'align', MarkedTableGrid.of(table))
  const alignments = table.columns.map((column, index) => fromHead[index] ?? column.align ?? column.resolvedAlign)
  if (header) return alignments
  for (const { cells } of placed.rows) for (const { cell, slot } of cells) alignments[slot] ??= cell.align
  return alignments
}

interface Frame { node: Node, path: string }

/**
 * Uses up one row of the row span over `column`. `covered` holds the rows left by column, negative for each column of a
 * cell but its first.
 */
function takeRow(covered: number[], column: number): void {
  const left = covered[column] ?? 0
  covered[column] = left > 0 ? left - 1 : left === -1 ? 0 : left + 1
}

function isLaterColumn(covered: readonly number[], column: number): boolean {
  return (covered[column] ?? 0) < 0
}

/** The first column from `column` on that no row span covers. Each one before it uses up a row. */
function firstFree(covered: number[], column: number): number {
  let free = column
  while ((covered[free] ?? 0) !== 0) takeRow(covered, free++)
  return free
}

function coverBelow(covered: number[], column: number, { colspan = 1, rowspan = 1 }: TableCellNode): void {
  const below = rowspan - 1
  covered[column] = below
  for (let at = column + 1; at < column + colspan; at++) covered[at] = below === 0 ? 0 : -below
}

class Assessment {
  private readonly diagnostics: TableFinding[] = []
  private readonly pending = new Map<TableField, TableFinding[]>()
  private readonly columnAlignFallback = new Set<number>()
  private readonly columnVAlignFallback = new Set<number>()
  private count = 0
  private readonly target: TableTarget
  private readonly max: number
  private readonly declarations: DocumentNode['extensions']
  private readonly profile: Profile
  private readonly sourceLines: boolean
  private readonly urlPolicy: UrlPolicy
  private get tableDropped(): boolean { return this.profile === 'comment' || this.profile === 'minimal' }

  constructor(target: TableTarget, max: number, declarations: DocumentNode['extensions'], profile: Profile,
    sourceLines: boolean, urlPolicy: UrlPolicy) {
    this.target = target
    this.max = max
    this.declarations = declarations
    this.profile = profile
    this.sourceLines = sourceLines
    this.urlPolicy = urlPolicy
  }

  private add(path: string, field: TableField, reason: TableReason): void {
    this.count++
    const entries = this.pending.get(field) ?? []
    if (entries.length < this.max) entries.push({ code: 'table-field-degraded', path, field, reason })
    this.pending.set(field, entries)
  }

  private finishTable(): void {
    for (const field of CHECKED) {
      for (const finding of this.pending.get(field) ?? []) {
        if (this.diagnostics.length < this.max) this.diagnostics.push(finding)
      }
    }
    this.pending.clear()
  }

  private attrs(node: Node, path: string, rowHead = false, omitted = false, inHead = false): void {
    const reason = this.target === 'markdown' ? 'conditional' : 'omitted'
    const all = this.target !== 'html' || this.tableDropped || node.type === 'table_column' || omitted
    this.languageAttributes(node, path, all, reason)
    if (node.attrs === undefined) return
    if (all && node.attrs.id !== undefined) this.add(`${path}/attrs/id`, 'attributes', reason)
    node.attrs.classes?.forEach((value, index) => {
      if (all || keyValue('class', value) === '') this.add(`${path}/attrs/classes/${index}`, 'attributes', reason)
    })
    node.attrs.keyValues?.forEach(([name, value], index) => {
      if (all || htmlOmits(node, name, value, rowHead, inHead, this.sourceLines)
        || isAuthoredAttributeValueFiltered(name, value, this.urlPolicy)) {
        this.add(`${path}/attrs/keyValues/${index}`, 'attributes', reason)
      }
    })
  }

  private languageAttributes(node: Node, path: string, omitted: boolean, reason: TableReason): void {
    if ('lang' in node && node.lang !== undefined && (omitted || keyValue('lang', node.lang) !== node.lang)) {
      this.add(`${path}/lang`, 'attributes', reason)
    }
    if (omitted && 'dir' in node && node.dir !== undefined) this.add(`${path}/dir`, 'attributes', reason)
  }

  private cell(cell: TableCellNode, path: string, firstHeader: boolean, rowHead: boolean, inHead: boolean,
    columnAlign?: TableCellNode['align']): void {
    this.attrs(cell, path, rowHead, cell.span !== undefined, inHead)
    cell.children.forEach((child, index) => this.attrs(child, `${path}/children/${index}`, false,
      cell.span !== undefined || child.type === 'cell_paragraph'))
    if (this.target === 'html' && !this.tableDropped) {
      if (cell.span !== undefined) this.htmlMarkerFields(cell, path)
      return
    }
    this.cellStructure(cell, path, firstHeader, rowHead, columnAlign)
    this.cellAssociations(cell, path)
  }

  private htmlMarkerFields(cell: TableCellNode, path: string): void {
    if ((cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1) this.add(path, 'cell-span', 'omitted')
    if (cell.header) this.add(path, 'header-role', 'omitted')
    if (cell.align !== undefined) this.add(path, 'cell-alignment', 'omitted')
    if (cell.valign !== undefined) this.add(path, 'cell-alignment', 'omitted')
    if (cell.children.length > 0) this.add(path, 'cell-blocks', 'omitted')
    this.cellAssociations(cell, path)
  }

  private cellStructure(cell: TableCellNode, path: string, firstHeader: boolean, rowHead: boolean,
    columnAlign?: TableCellNode['align']): void {
    if ((cell.header || rowHead) && (this.target !== 'markdown' || !firstHeader)) this.add(path, 'header-role',
      this.target === 'markdown' ? 'conditional' : 'flattened')
    if ((cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1) this.add(path, 'cell-span', 'flattened')
    this.cellAlignment(cell, path, columnAlign)
    if (cell.span !== undefined && cell.children.length > 0
      || cell.children.length > 1 || cell.children.some(child => child.type !== 'cell_paragraph')) {
      this.add(path, 'cell-blocks', this.target === 'markdown' ? 'conditional' : 'flattened')
    }
  }

  private cellAlignment(cell: TableCellNode, path: string, columnAlign?: TableCellNode['align']): void {
    if (cell.align !== undefined && (this.target === 'markdown'
      ? cell.align !== columnAlign : cell.align !== 'left')) {
      this.add(path, 'cell-alignment', this.target === 'markdown' ? 'conditional' : 'omitted')
    }
    if (cell.valign !== undefined && (this.target !== 'html' || this.tableDropped)) {
      this.add(path, 'cell-alignment', 'omitted')
    }
  }

  private cellAssociations(cell: TableCellNode, path: string): void {
    if (cell.scope !== undefined) this.add(path, 'header-association', 'omitted')
    if (cell.headerIds !== undefined && cell.headerIds.length > 0) this.add(path, 'header-association', 'omitted')
  }

  private row(row: TableRowNode, path: string, firstHeader: boolean, rowHeadColumns: number, inHead: boolean,
    aligns: (TableCellNode['align'] | undefined)[], covered: number[], placed: readonly PlacedCell[]): void {
    this.attrs(row, path)
    const columns = this.markerSpans(row, path, covered)
    row.children.forEach((cell, index) => {
      const column = columns[index] ?? index
      if (cell.span === undefined && cell.align === undefined) this.columnAlignFallback.add(column)
      if (cell.span === undefined && cell.valign === undefined) this.columnVAlignFallback.add(column)
      this.cell(cell, `${path}/children/${index}`, firstHeader, column < rowHeadColumns, inHead,
        aligns[this.target === 'markdown' ? placed[index]?.slot ?? index : column])
    })
  }

  private markerSpans(row: TableRowNode, path: string, covered: number[]): number[] {
    const marked = row.children.some(cell => cell.span !== undefined)
    let column = 0
    let horizontalEnd = 0
    // C2-B-172: whether the cell to the left joined a cell above, which the `<` marks for its other columns join too.
    let joinedRow = false
    const columns: number[] = []
    row.children.forEach((cell, index) => {
      if (!marked) column = firstFree(covered, column)
      columns.push(column)
      const width = cell.colspan ?? 1
      if (cell.span === 'rowspan') {
        joinedRow = (covered[column] ?? 0) > 0
        if (joinedRow) takeRow(covered, column)
        else this.add(`${path}/children/${index}`, 'cell-span', 'flattened')
      } else if (cell.span === 'colspan') {
        if (joinedRow && isLaterColumn(covered, column)) takeRow(covered, column)
        else if (column >= horizontalEnd) this.add(`${path}/children/${index}`, 'cell-span', 'flattened')
      } else {
        joinedRow = false
        horizontalEnd = column + width
        coverBelow(covered, column, cell)
      }
      column += marked ? 1 : width
    })
    return columns
  }

  private groupPartition(group: TableNode['children'][number], path: string, total: number): void {
    if (group.type === 'comment') return
    if (this.target === 'html' && !this.tableDropped && !group.children.some(child => child.type === 'table_row')) {
      this.add(path, 'group-partition', 'omitted')
    } else if ((this.target !== 'html' || this.tableDropped)
      && (this.tableDropped || total > 1 || group.type !== 'table_body')) {
      this.add(path, 'group-partition', 'flattened')
    }
  }

  private groups(table: TableNode, path: string): void {
    const total = table.children.filter(node => node.type !== 'comment').length
    const placed = placeTable(table)
    const aligns = markdownAlignments(table, placed)
    let rowsSeen = 0
    for (const [groupIndex, group] of table.children.entries()) {
      if (group.type === 'comment') continue
      const covered: number[] = []
      const groupPath = `${path}/children/${groupIndex}`
      this.attrs(group, groupPath, false, !group.children.some(child => child.type === 'table_row'))
      this.groupPartition(group, groupPath, total)
      for (const [rowIndex, row] of group.children.entries()) {
        if (row.type !== 'table_row') continue
        const fullHeader = row.children.length > 0 && row.children.every(cell => cell.header || cell.span !== undefined)
        const firstHeader = this.target === 'markdown' && rowsSeen === 0 && fullHeader
        this.row(row, `${groupPath}/children/${rowIndex}`, firstHeader,
          group.type === 'table_body' ? group.rowHeadColumns ?? 0 : 0, group.type === 'table_head', aligns, covered,
          placed.rows[rowsSeen]?.cells ?? [])
        rowsSeen++
      }
    }
  }

  private column(column: TableColumnNode, path: string, index: number,
    headAlign?: TableCellNode['align'], headValign?: TableCellNode['valign']): void {
    this.attrs(column, path)
    if (column.width !== undefined && (this.target !== 'html' || this.tableDropped)) this.add(path, 'column-width',
      this.target === 'markdown' ? 'conditional' : 'omitted')
    this.columnAlignment(column, path, index, headAlign, headValign)
  }

  private columnAlignment(column: TableColumnNode, path: string, index: number,
    headAlign?: TableCellNode['align'], headValign?: TableCellNode['valign']): void {
    const align = headAlign ?? column.align ?? column.resolvedAlign
    const valign = headValign ?? column.valign ?? column.resolvedValign
    if (align !== undefined && align !== 'left'
      && (this.target !== 'html' || this.tableDropped) && this.target !== 'markdown'
      && this.columnAlignFallback.has(index)) {
      this.add(path, 'cell-alignment', 'omitted')
    }
    if (valign !== undefined && (this.target !== 'html' || this.tableDropped)
      && this.columnVAlignFallback.has(index)) {
      this.add(path, 'cell-alignment', 'omitted')
    }
  }

  private table(table: TableNode, path: string): void {
    this.attrs(table, path)
    if (table.caption !== undefined) {
      this.attrs(table.caption, `${path}/caption`, false, true)
      const visible = table.caption.children.filter(visibleCaptionBlock)
      const single = visible.length === 1 ? visible[0] : undefined
      const inline = single?.type === 'paragraph' && single.caption === undefined && !bareCaptionImage(single)
        ? single : undefined
      table.caption.children.forEach((child, index) => this.attrs(child, `${path}/caption/children/${index}`,
        false, child === inline || !visibleCaptionBlock(child)))
      if (this.target !== 'html' || this.tableDropped) this.add(`${path}/caption`, 'caption-association',
        this.target === 'markdown' ? 'conditional' : 'flattened')
      if (table.caption.short !== undefined) this.add(`${path}/caption/short`, 'caption-short', 'omitted')
    }
    this.columnAlignFallback.clear()
    this.columnVAlignFallback.clear()
    this.groups(table, path)
    const grid = MarkedTableGrid.of(table)
    const headAligns = headMarks(table, 'align', grid)
    const headValigns = headMarks(table, 'valign', grid)
    table.columns.forEach((column, index) => this.column(column, `${path}/columns/${index}`, index,
      headAligns[index], headValigns[index]))
    this.finishTable()
  }

  walk(tree: DocumentNode): TablePreservationReport {
    const stack: Frame[] = [{ node: tree, path: '' }]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) break
      if (current.node.type === 'table') this.table(current.node, current.path)
      const children: Frame[] = []
      forEachSlot(current.node, (nodes, step, single) => {
        nodes.forEach((node, index) => children.push({ node, path: `${current.path}/${step}${single ? '' : `/${index}`}` }))
      }, SOURCE_ORDER, this.declarations)
      for (const child of children.reverse()) stack.push(child)
    }
    return { assessment: 'table-structure-v2', target: this.target, complete: false, checked: [...CHECKED],
      unchecked: [...UNCHECKED], diagnostics: this.diagnostics, totalDiagnostics: this.count,
      truncated: this.count > this.diagnostics.length, maxDiagnostics: this.max }
  }
}

function validateTargetOptions(target: TableTarget, options: TablePreservationOptions): void {
  const { maxDiagnostics, strictPreservation, ...targetOptions } = options
  if (target === 'html') readOptions(targetOptions, 'render')
  else checkExportOptions(targetOptions, target === 'ansi' ? ['useColors'] : target === 'markdown' ? ['roundtrip'] : [], target)
}

function validateAssessmentObject(options: TablePreservationOptions): void {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new CarveOptionError('options', 'not an object')
  }
}

/** Assess the four target table matrix, keeping bounded detail and the full count (C2-T-074). */
export function assessTablePreservation<T extends TableTarget>(tree: ReadonlyDocumentNode, target: T,
  options?: TableTargetOptions<NoInfer<T>>): TablePreservationReport
export function assessTablePreservation(input: ReadonlyDocumentNode, target: TableTarget,
  options: TablePreservationOptions = {}): TablePreservationReport {
  const tree = treeForReader(input)
  if (!TARGETS.includes(target)) throw new CarveOptionError('target', 'unsupported table target')
  validateAssessmentObject(options)
  const max = options.maxDiagnostics === undefined ? 100 : options.maxDiagnostics
  if (!Number.isSafeInteger(max) || max < 0) throw new CarveOptionError('maxDiagnostics', 'not a count')
  if (options.strictPreservation !== undefined && typeof options.strictPreservation !== 'boolean') {
    throw new CarveOptionError('strictPreservation', 'not a boolean')
  }
  validateTargetOptions(target, options)
  validateTree(tree, undefined, undefined, options.extensions ?? [])
  const report = new Assessment(target, max, tree.extensions, options.profile ?? 'full', options.sourceLines === true,
    options.urlPolicy ?? {}).walk(tree)
  if (options.strictPreservation === true && report.totalDiagnostics > 0) throw new CarvePreservationError(report)
  return report
}
