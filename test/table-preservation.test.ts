import { describe, expect, it } from 'vitest'
import { assessTablePreservation, CarveInputError, CarveOptionError, CarvePreservationError, parse, renderWithDiagnostics,
  renderWithTablePreservation } from '../public/index.ts'

describe('table preservation (C2-T-074 and C2-T-075)', () => {
  it('keeps the matrix explicitly incomplete even without a table', () => {
    const tree = parse('a\n')
    for (const target of ['html', 'markdown', 'plain', 'ansi'] as const) {
      const report = assessTablePreservation(tree, target)
      expect(report.complete).toBe(false)
      expect(report.totalDiagnostics).toBe(0)
      expect(report.checked).toContain('cell-span')
      expect(report.unchecked).toContain('non-table-semantics')
    }
  })

  it('returns independent matrix metadata for each assessment', () => {
    const tree = parse('a\n')
    const first = assessTablePreservation(tree, 'html')
    const checked = first.checked as string[]
    const unchecked = first.unchecked as string[]
    checked.push('changed')
    unchecked.push('changed')
    const second = assessTablePreservation(tree, 'html')
    expect(second.checked).not.toContain('changed')
    expect(second.unchecked).not.toContain('changed')
  })

  it('leaves a supplied tree unchanged when the renderer resolves columns', () => {
    const tree = parse('|={>} H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.columns[0] === undefined) throw new Error('table column missing')
    delete table.columns[0].resolvedAlign
    const before = JSON.stringify(tree)
    const rendered = renderWithTablePreservation(tree, 'html')
    expect(rendered.output).toContain('<table')
    expect(JSON.stringify(tree)).toBe(before)
  })

  it('preserves a native table in HTML and matches direct rendering', () => {
    const source = '|= Name |= Qty |\n| Apples | 3 |\n'
    const tree = parse(source)
    expect(assessTablePreservation(tree, 'html').totalDiagnostics).toBe(0)
    const combined = renderWithTablePreservation(tree, 'html')
    expect(combined.output).toBe(renderWithDiagnostics(tree).html)
    expect(combined.diagnostics).toEqual(renderWithDiagnostics(tree).diagnostics)
  })

  it('counts table losses beyond the retained cap and refuses strict mode', () => {
    const tree = parse('|= Name |= Qty |\n| Apples | 3 |\n^ Inventory\n')
    const report = assessTablePreservation(tree, 'plain', { maxDiagnostics: 0 })
    expect(report.totalDiagnostics).toBeGreaterThan(0)
    expect(report.diagnostics).toEqual([])
    expect(report.truncated).toBe(true)
    expect(() => renderWithTablePreservation(tree, 'plain', { strictPreservation: true, maxDiagnostics: 0 }))
      .toThrow(CarvePreservationError)
  })

  it('reports the short caption even for HTML', () => {
    const tree = parse('|= A |\n| b |\n^ Caption\n')
    const table = tree.children.find(node => node.type === 'table')
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    table.caption.short = [{ type: 'text', value: 'Short' }]
    const report = assessTablePreservation(tree, 'html')
    expect(report.diagnostics).toMatchObject([{ field: 'caption-short', reason: 'omitted' }])
  })

  it('uses the Markdown fallback alignment and counts distinct omitted attributes', () => {
    const tree = parse('| a | b |\n| c | d |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const group = table.children.find(node => node.type === 'table_body')
    const row = group?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.align = 'right'
    row.attrs = { id: 'r', classes: ['one', 'two'] }
    const report = assessTablePreservation(tree, 'markdown')
    expect(report.diagnostics.some(entry => entry.field === 'cell-alignment')).toBe(false)
    expect(report.diagnostics.filter(entry => entry.field === 'attributes')).toHaveLength(3)
  })

  it('reports a table removed by the selected profile', () => {
    const tree = parse('|= H |\n| x |\n')
    const report = renderWithTablePreservation(tree, 'html', { profile: 'minimal' }).preservation
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ field: 'group-partition', reason: 'flattened' }))
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ field: 'header-role', reason: 'flattened' }))
    expect(() => renderWithTablePreservation(tree, 'html', { profile: 'minimal', strictPreservation: true }))
      .toThrow(CarvePreservationError)
  })

  it('reports body row headers and column attributes that targets omit', () => {
    const tree = parse('| a | b |\n| c | d |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    body.rowHeadColumns = 1
    table.columns[0]!.attrs = { id: 'key' }
    expect(assessTablePreservation(tree, 'markdown').diagnostics.some(entry => entry.field === 'header-role')).toBe(true)
    expect(assessTablePreservation(tree, 'html').diagnostics).toMatchObject([
      { path: '/children/0/columns/0/attrs/id', field: 'attributes', reason: 'omitted' },
    ])
  })

  it('keeps effective left alignment in plain text', () => {
    const tree = parse('| a |\n| b |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.align = 'left'
    expect(assessTablePreservation(tree, 'plain').diagnostics.some(entry => entry.field === 'cell-alignment')).toBe(false)
  })

  it('uses matrix order before the detail cap and reports filtered HTML attributes', () => {
    const tree = parse('|= H |\n| x |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.attrs = { id: 'key' }
    const plain = assessTablePreservation(tree, 'plain', { maxDiagnostics: 1 })
    expect(plain.diagnostics).toMatchObject([{ field: 'caption-association' }])
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.attrs = { keyValues: [['colspan', '2']] }
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes', path: '/children/0/children/1/children/0/children/0/attrs/keyValues/0' }),
    )
  })

  it('reports alignment from resolved column fields', () => {
    const tree = parse('| a |\n| b |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.columns[0]!.resolvedAlign = 'right'
    expect(assessTablePreservation(tree, 'plain').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'cell-alignment', path: '/children/0/columns/0' }),
    )
    table.columns[0]!.resolvedValign = 'middle'
    expect(assessTablePreservation(tree, 'plain').diagnostics.filter(entry => entry.field === 'cell-alignment')).toHaveLength(2)
  })

  it('does not count a column alignment overridden by every cell', () => {
    const tree = parse('| a |\n| b |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.columns[0]!.resolvedAlign = 'right'
    for (const group of table.children) {
      if (group.type === 'comment') continue
      for (const row of group.children) {
        if (row.type === 'table_row') row.children[0]!.align = 'left'
      }
    }
    expect(assessTablePreservation(tree, 'plain').diagnostics.some(entry =>
      entry.field === 'cell-alignment')).toBe(false)
  })

  it('does not count a column vertical alignment overridden by every cell', () => {
    const tree = parse('| a |\n| b |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.columns[0]!.resolvedValign = 'middle'
    for (const group of table.children) {
      if (group.type === 'comment') continue
      for (const row of group.children) {
        if (row.type === 'table_row') row.children[0]!.valign = 'top'
      }
    }
    expect(assessTablePreservation(tree, 'plain').diagnostics.some(entry =>
      entry.field === 'cell-alignment' && entry.path === '/children/0/columns/0')).toBe(false)
  })

  it('counts reserved HTML attributes and accepts a target selected at runtime', () => {
    const tree = parse('| a |\n| b |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.attrs = { keyValues: [['data-carve-ref', 'lost']] }
    for (const target of ['html', 'plain'] as const) {
      expect(renderWithTablePreservation(tree, target).preservation.diagnostics).toContainEqual(
        expect.objectContaining({ field: 'attributes' }),
      )
    }
  })

  it('counts a scope key replaced by HTML and retains head alignment in Markdown', () => {
    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const head = table.children.find(node => node.type === 'table_head')
    const row = head?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('head row missing')
    row.children[0]!.attrs = { keyValues: [['scope', 'row']] }
    row.children[0]!.align = 'right'
    delete table.columns[0]!.align
    delete table.columns[0]!.resolvedAlign
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes' }),
    )
    expect(assessTablePreservation(tree, 'markdown').diagnostics.some(entry => entry.field === 'cell-alignment'))
      .toBe(false)
  })

  it('accepts a scope key whose value equals the generated header scope', () => {
    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const head = table.children.find(node => node.type === 'table_head')
    const row = head?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row' || row.children[0] === undefined) throw new Error('head row missing')
    row.children[0].attrs = { keyValues: [['scope', 'col']] }
    expect(assessTablePreservation(tree, 'html').diagnostics.some(entry =>
      entry.path.endsWith('/attrs/keyValues/0'))).toBe(false)
  })

  it('applies source profile limits and source-line attribute replacement', () => {
    const source = `|= H |\n| ${'x'.repeat(10_000)} |\n`
    expect(() => renderWithDiagnostics(source, { profile: 'minimal' })).toThrow(CarveInputError)
    expect(() => renderWithTablePreservation(source, 'html', { profile: 'minimal' })).toThrow(CarveInputError)

    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.attrs = { keyValues: [['data-source-line', '99']] }
    expect(renderWithTablePreservation(tree, 'html', { sourceLines: true }).preservation.diagnostics)
      .toContainEqual(expect.objectContaining({ field: 'attributes', path: '/children/0/attrs/keyValues/0' }))
  })

  it('uses export source limits for Markdown, plain text, and ANSI', () => {
    const source = 'x'.repeat(10_001)
    for (const target of ['markdown', 'plain', 'ansi'] as const) {
      expect(() => renderWithTablePreservation(source, target, { profile: 'minimal' })).not.toThrow()
    }
  })

  it('assesses resolved HTML source columns before dropping the table', () => {
    const source = '|={>} H |\n| a |\n'
    const report = renderWithTablePreservation(source, 'html', { profile: 'minimal' }).preservation
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ field: 'cell-alignment', path: '/children/0/columns/0' }),
    )
  })

  it('keeps source diagnostics in the combined result', () => {
    const source = '{{ missing.crv }}\n'
    const direct = renderWithDiagnostics(source)
    const combined = renderWithTablePreservation(source, 'html')
    expect(combined.output).toBe(direct.html)
    expect(combined.diagnostics).toEqual(direct.diagnostics)
    expect(renderWithTablePreservation(source, 'markdown').diagnostics.map(entry => entry.code))
      .toEqual(['include-unresolved'])
  })

  it('reports filtered HTML values and keeps cell source-line attributes', () => {
    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.attrs = { keyValues: [['href', 'javascript:alert(1)'], ['data-source-line', '99']] }
    const combined = renderWithTablePreservation(tree, 'html', { sourceLines: true })
    expect(combined.preservation.diagnostics).toContainEqual(
      expect.objectContaining({ path: '/children/0/children/1/children/0/children/0/attrs/keyValues/0' }),
    )
    expect(combined.preservation.diagnostics.some(entry => entry.path.endsWith('/attrs/keyValues/1'))).toBe(false)
  })

  it('counts filtered classes, URL policy losses, and attrs on omitted groups', () => {
    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.attrs = { classes: ['javascript:alert(1)'] }
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    const row = body.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.attrs = { keyValues: [['ping', 'https://example.com']] }
    const report = renderWithTablePreservation(tree, 'html', { urlPolicy: { deny: ['https'] } }).preservation
    expect(report.diagnostics.map(entry => entry.path)).toContain('/children/0/attrs/classes/0')
    expect(report.diagnostics.map(entry => entry.path)).toContain(
      '/children/0/children/1/children/0/children/0/attrs/keyValues/0',
    )

    body.children = []
    body.attrs = { id: 'group', classes: ['one'], keyValues: [['title', 'note']] }
    const empty = assessTablePreservation(tree, 'html')
    expect(empty.diagnostics.map(entry => entry.path)).toEqual(expect.arrayContaining([
      '/children/0/children/1/attrs/id', '/children/0/children/1/attrs/classes/0',
      '/children/0/children/1/attrs/keyValues/0',
    ]))
  })

  it('finds a span marker without its owning count', () => {
    const tree = parse('| a | b |\n| ^ | c |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    delete row.children[0]!.rowspan
    expect(assessTablePreservation(tree, 'html').diagnostics.some(entry => entry.field === 'cell-span')).toBe(true)
    expect(assessTablePreservation(tree, 'plain').diagnostics.some(entry => entry.field === 'cell-span')).toBe(true)
    const marker = body?.children.find(node => node.type === 'table_row' && node.children.some(cell => cell.span !== undefined))
    if (marker?.type !== 'table_row') throw new Error('marker row missing')
    marker.children[0]!.attrs = { id: 'hidden-marker' }
    expect(assessTablePreservation(tree, 'html').diagnostics.map(entry => entry.path)).toContain(
      '/children/0/children/0/children/1/children/0/attrs/id',
    )
  })

  it('keeps exact source ranges for HTML render losses', () => {
    const source = '|= H |\n| [foo](javascript:alert(1)) |\n'
    expect(renderWithTablePreservation(source, 'html').diagnostics).toEqual(renderWithDiagnostics(source).diagnostics)
  })

  it('refuses invalid renderer options in standalone assessments', () => {
    const tree = parse('| a |\n| b |\n')
    expect(() => assessTablePreservation(tree, 'html', { profile: 'invalid' as never })).toThrow()
    expect(() => assessTablePreservation(tree, 'html', { sourceLines: 'yes' as never })).toThrow()
    expect(() => assessTablePreservation(tree, 'html', { urlPolicy: { deny: 'https' as never } })).toThrow()
    for (const bad of [null, 3, []]) {
      expect(() => assessTablePreservation(tree, 'html', bad as never)).toThrow(CarveOptionError)
      expect(() => renderWithTablePreservation(tree, 'html', bad as never)).toThrow(CarveOptionError)
    }
    expect(() => assessTablePreservation(tree, 'plain', { maxDiagnostics: null as never })).toThrow(CarveOptionError)
    expect(() => renderWithTablePreservation(tree, 'plain', { maxDiagnostics: null as never })).toThrow(CarveOptionError)
    expect(() => renderWithTablePreservation(tree, 'markdown', {
      roundtrip: 'yes' as never, strictPreservation: true,
    })).toThrow(CarveOptionError)
    expect(() => renderWithTablePreservation(tree, 'markdown', {
      maxLosses: -1, strictPreservation: true,
    })).toThrow(CarveOptionError)
    expect(assessTablePreservation(tree, 'markdown', { roundtrip: true }).target).toBe('markdown')
    expect(assessTablePreservation(tree, 'ansi', { useColors: false }).target).toBe('ansi')
  })

  it('uses the Markdown delimiter alignment for a first body header', () => {
    const tree = parse('| a |\n| b |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.header = true
    row.children[0]!.align = 'right'
    expect(assessTablePreservation(tree, 'markdown').diagnostics.some(entry => entry.field === 'cell-alignment'))
      .toBe(true)
  })

  it('uses physical columns after a count-only rowspan', () => {
    const tree = parse('| a | b |\n| ^ | c |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    const rows = body.children.filter(node => node.type === 'table_row')
    if (rows[1]?.type !== 'table_row') throw new Error('second row missing')
    rows[1].children.shift()
    body.rowHeadColumns = 1
    expect(assessTablePreservation(tree, 'plain').diagnostics.some(entry =>
      entry.field === 'header-role' && entry.path.endsWith('/children/1/children/0'))).toBe(false)
  })

  it('numbers each of many groups by its place among the children', () => {
    const tree = parse('| a |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children[0]!
    table.children = Array.from({ length: 3 }, (_, at) => at === 1 ? { type: 'comment', form: 'line', value: 'c' } : structuredClone(body)) as typeof table.children
    expect(assessTablePreservation(tree, 'plain').diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0', '/children/0/children/2'])
  })

  it('uses the column that Markdown writes after a count-only rowspan', () => {
    const tree = parse('| a | b |\n| ^ | c |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    const rows = body.children.filter(node => node.type === 'table_row')
    if (rows[1]?.type !== 'table_row') throw new Error('second row missing')
    rows[1].children.shift()
    table.columns[0]!.resolvedAlign = 'right'
    table.columns[1]!.resolvedAlign = 'left'
    rows[1].children[0]!.align = 'left'
    expect(assessTablePreservation(tree, 'markdown').diagnostics.some(entry =>
      entry.field === 'cell-alignment' && entry.path.endsWith('/children/1/children/0'))).toBe(false)
  })

  it('counts fields dropped with an HTML span marker', () => {
    const tree = parse('| a | b |\n| ^ | c |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    const first = body.children[0]
    if (first?.type !== 'table_row') throw new Error('first row missing')
    first.children[0]!.header = true
    first.children[0]!.attrs = { id: 'x' }
    const marker = body.children.find((row, index) => index === 1 && row.type === 'table_row')
    if (marker?.type !== 'table_row') throw new Error('marker row missing')
    const cell = marker.children[0]!
    cell.scope = 'row'
    cell.headerIds = ['x']
    cell.align = 'left'
    cell.valign = 'middle'
    cell.colspan = 2
    const fields = assessTablePreservation(tree, 'html').diagnostics.map(entry => entry.field)
    expect(fields.filter(field => field === 'cell-alignment')).toHaveLength(2)
    expect(fields.filter(field => field === 'header-association')).toHaveLength(2)
    expect(fields).toContain('cell-span')
  })

  it('counts content discarded with an HTML span marker', () => {
    const tree = parse('| a | b |\n| ^ | c |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    const row = body.children[1]
    if (row?.type !== 'table_row') throw new Error('marker row missing')
    row.children[0]!.children = [{ type: 'cell_paragraph', children: [{ type: 'text', value: 'LOST' }] }]
    const result = renderWithTablePreservation(tree, 'html')
    expect(result.output).not.toContain('LOST')
    expect(result.preservation.diagnostics.some(entry => entry.field === 'cell-blocks')).toBe(true)
    for (const target of ['markdown', 'plain', 'ansi'] as const) {
      const exported = renderWithTablePreservation(tree, target)
      expect(exported.output).not.toContain('LOST')
      expect(exported.preservation.diagnostics.some(entry => entry.field === 'cell-blocks')).toBe(true)
    }
  })

  it('does not inherit alignment through a non-rendered span marker', () => {
    const tree = parse('| a | b |\n| ^ | c |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const body = table.children.find(node => node.type === 'table_body')
    if (body?.type !== 'table_body') throw new Error('body missing')
    const row = body.children[0]
    if (row?.type !== 'table_row') throw new Error('owner row missing')
    row.children[0]!.align = 'left'
    table.columns[0]!.resolvedAlign = 'right'
    expect(assessTablePreservation(tree, 'plain').diagnostics.some(entry =>
      entry.field === 'cell-alignment' && entry.path === '/children/0/columns/0')).toBe(false)
  })

  it('counts table caption and cell paragraph attributes omitted by HTML', () => {
    const tree = parse('|= H |\n| x |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    table.caption.attrs = { id: 'caption' }
    const body = table.children.find(node => node.type === 'table_body')
    const row = body?.children.find(node => node.type === 'table_row')
    const paragraph = row?.type === 'table_row' ? row.children[0]?.children[0] : undefined
    if (paragraph?.type !== 'cell_paragraph') throw new Error('cell paragraph missing')
    paragraph.attrs = { id: 'cell-text' }
    const report = assessTablePreservation(tree, 'html')
    expect(report.diagnostics.map(entry => entry.path)).toContain('/children/0/caption/attrs/id')
    expect(report.diagnostics.map(entry => entry.path)).toContain(
      '/children/0/children/1/children/0/children/0/children/0/attrs/id',
    )
  })

  it('counts attributes on a single caption paragraph inlined by HTML', () => {
    const tree = parse('|= H |\n| x |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    const paragraph = table.caption.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('caption paragraph missing')
    paragraph.attrs = { id: 'caption-text' }
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes', path: '/children/0/caption/children/0/attrs/id' }),
    )
  })

  it('counts caption paragraph attributes after an invisible comment', () => {
    const tree = parse('|= H |\n| x |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    const paragraph = table.caption.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('caption paragraph missing')
    table.caption.children.unshift({ type: 'comment', form: 'line', value: 'hidden' })
    paragraph.attrs = { id: 'caption-text' }
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes', path: '/children/0/caption/children/1/attrs/id' }),
    )
  })

  it('counts caption attributes after an empty paragraph hidden by HTML', () => {
    const tree = parse('|= H |\n| x |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    const paragraph = table.caption.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('caption paragraph missing')
    table.caption.children.unshift({ type: 'paragraph', children: [] })
    paragraph.attrs = { id: 'caption-text' }
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes', path: '/children/0/caption/children/1/attrs/id' }),
    )
  })

  it('counts language and direction omitted from table output', () => {
    const tree = parse('| a |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    table.lang = 'de'
    table.dir = 'rtl'
    table.caption.lang = 'fr'
    table.caption.dir = 'ltr'
    const markdown = assessTablePreservation(tree, 'markdown')
    expect(markdown.diagnostics.map(entry => entry.path)).toEqual(expect.arrayContaining([
      '/children/0/lang', '/children/0/dir', '/children/0/caption/lang', '/children/0/caption/dir',
    ]))
    const html = assessTablePreservation(tree, 'html')
    expect(html.diagnostics.map(entry => entry.path)).toEqual(expect.arrayContaining([
      '/children/0/caption/lang', '/children/0/caption/dir',
    ]))
  })

  it('counts an HTML language value filtered by the renderer', () => {
    const tree = parse('| a |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.lang = 'javascript:evil'
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes', path: '/children/0/lang' }),
    )
  })

  it('counts an authored direction shadowed by the table field', () => {
    const tree = parse('| a |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    table.dir = 'rtl'
    table.attrs = { keyValues: [['dir', 'ltr']] }
    expect(assessTablePreservation(tree, 'html').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'attributes', path: '/children/0/attrs/keyValues/0' }),
    )
  })

  it('uses the current column mark over a stale resolved alignment', () => {
    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.columns[0] === undefined) throw new Error('table column missing')
    table.columns[0].align = 'right'
    table.columns[0].resolvedAlign = 'left'
    expect(assessTablePreservation(tree, 'plain').diagnostics).toContainEqual(
      expect.objectContaining({ field: 'cell-alignment', path: '/children/0/columns/0' }),
    )
  })

  it('counts attributes on each paragraph of a flattened caption', () => {
    const tree = parse('| a |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    const first = table.caption.children[0]
    if (first?.type !== 'paragraph') throw new Error('caption paragraph missing')
    first.attrs = { id: 'first' }
    table.caption.children.push({ type: 'paragraph', attrs: { id: 'second' },
      children: [{ type: 'text', value: 'More' }] })
    for (const target of ['markdown', 'plain', 'ansi'] as const) {
      const paths = assessTablePreservation(tree, target).diagnostics.map(entry => entry.path)
      expect(paths).toContain('/children/0/caption/children/0/attrs/id')
      expect(paths).toContain('/children/0/caption/children/1/attrs/id')
    }
  })

  it('uses head-cell alignment when Markdown resolves a supplied tree', () => {
    const tree = parse('|= H |\n| x |\n')
    const table = tree.children[0]
    if (table?.type !== 'table') throw new Error('table missing')
    const head = table.children.find(group => group.type === 'table_head')
    const cell = head?.children.find(row => row.type === 'table_row')
    if (cell?.type !== 'table_row' || cell.children[0] === undefined) throw new Error('head cell missing')
    cell.children[0].align = 'right'
    delete table.columns[0]?.resolvedAlign
    expect(assessTablePreservation(tree, 'markdown').diagnostics.some(entry =>
      entry.field === 'cell-alignment')).toBe(false)
  })

  it('distinguishes hidden and bare-image caption paragraphs in HTML', () => {
    const tree = parse('|= H |\n| x |\n^ Caption\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('table caption missing')
    const paragraph = table.caption.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('caption paragraph missing')
    paragraph.attrs = { id: 'caption-id' }
    paragraph.children = [{ type: 'comment', form: 'line', value: 'hidden' }]
    expect(assessTablePreservation(tree, 'html').diagnostics.map(entry => entry.path)).toContain(
      '/children/0/caption/children/0/attrs/id')
    paragraph.role = 'image'
    paragraph.children = [{ type: 'image', src: 'image.png', alt: 'x' }]
    expect(assessTablePreservation(tree, 'html').diagnostics.map(entry => entry.path)).not.toContain(
      '/children/0/caption/children/0/attrs/id')
  })
})
