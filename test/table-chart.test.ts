// The standard extension carve.tableChart: a chart drawn from a pipe table by the document transform of section 2.2.
import { describe, expect, it } from 'vitest'
import {
  chart, details, headingNumbers, tableChart, type TableChartOptions, withExtensions,
} from '../public/extensions.ts'
import { type DocumentNode, format, parse, render, renderDiff, renderWithDiagnostics, type RenderOptions } from '../src/index.ts'
import { EXPORT_TARGETS, exportTo } from '../src/export/index.ts'

const ISSUE = '{#sales chart=bar}\n|= Quarter |= North |= South |\n| Q1 | 120 | 98 |\n| Q2 | 135 | 104 |\n^ Sales by region\n'
const ROWS = [
  '<thead>', '  <tr><th scope="col">Quarter</th><th scope="col">North</th><th scope="col">South</th></tr>', '</thead>',
  '<tbody>', '  <tr><td>Q1</td><td>120</td><td>98</td></tr>', '  <tr><td>Q2</td><td>135</td><td>104</td></tr>', '</tbody>',
]
const JSON_TEXT = '{"type":"bar","data":{"labels":["Q1","Q2"],"datasets":[{"label":"North","data":[120,135]},'
  + '{"label":"South","data":[98,104]}]}}'
const SCRIPT = `<script type="application/json">${JSON_TEXT}</script>`

function indented(lines: readonly string[], by: number): string {
  return lines.map((line) => ' '.repeat(by) + line).join('\n')
}

function table(attribute: string, value = '1'): string {
  return `{${attribute}}\n|= a |= b |\n| x | ${value} |\n`
}

function run(source: string, options: TableChartOptions = {}, more: RenderOptions = {}): ReturnType<typeof renderWithDiagnostics> {
  return renderWithDiagnostics(source, { ...tableChart(options), ...more })
}

/** The configurations as a page script reads them: the text up to the first closing tag. */
function configs(html: string): { type: string, data: { labels: string[], datasets: { label: string, data: number[] }[] } }[] {
  return [...html.matchAll(/<script type="application\/json">([\s\S]*?)<\/script/gi)].map((found) => JSON.parse(found[1]!) as never)
}

describe('drawing', () => {
  it('writes the marker of the chart fence above the table, in one figure', () => {
    expect(run(ISSUE)).toEqual({ diagnostics: [], suppressedDiagnostics: 0, html: [
      '<figure id="sales" class="chart-figure">',
      '  <figcaption>Sales by region</figcaption>',
      `  <div class="chart" role="img" aria-label="Sales by region">${SCRIPT}</div>`,
      '  <table chart="bar">', indented(ROWS, 4), '  </table>', '</figure>',
    ].join('\n') })
    const fence = render('```chart\n' + JSON_TEXT + '\n```\n', chart({ label: 'Sales by region' }))
    expect(run(ISSUE).html).toContain(fence)
  })

  it.each(['bar', 'line', 'pie'])('draws the type %s', (type) => {
    const { html, diagnostics } = run(`{chart=${type}}\n|= a |= b |\n| x | 1200 |\n| y | -3 |\n| z | 4.5 |\n`)
    expect(diagnostics).toEqual([])
    expect(configs(html)).toEqual([{ type, data: { labels: ['x', 'y', 'z'], datasets: [{ label: 'b', data: [1200, -3, 4.5] }] } }])
    expect(html).toContain('<div class="chart" role="img" aria-label="chart">')
  })

  it('copies the digits of a number as written', () => {
    expect(run(table('chart=bar', '12345678901234567890.10')).html).toContain('"data":[12345678901234567890.10]')
  })

  it('leaves the rows of the foot out of the data', () => {
    const { html } = run('{chart=bar footer-rows=1}\n|= a |= b |\n| x | 1 |\n| sum | 1 |\n')
    expect(configs(html)[0]?.data.labels).toEqual(['x'])
    expect(html).toContain('<tfoot>')
  })

  it('puts the table in a collapsed details element on request, open in static mode', () => {
    const body = ['<table chart="bar">', ...ROWS.map((line) => `  ${line}`), '</table>']
    expect(run(ISSUE, { table: 'details' }).html).toContain(`</div>\n  <details>\n    <summary>Data table</summary>\n${
      indented(body, 4)}\n  </details>\n</figure>`)
    const html = run(ISSUE, { table: 'details', summary: 'Zahlen & <b>', build: () => '<svg></svg>' }, { mode: 'static' }).html
    expect(html).toContain('<details open>\n    <summary>Zahlen &amp; &lt;b&gt;</summary>')
  })

  it('draws several charts, in a quote, a list, a note and another extension', () => {
    const inner = table('chart=line', '2').trimEnd()
    const source = `${table('chart=bar')}\n> ${inner.replace(/\n/g, '\n> ')}\n\n- x\n\n  ${inner.replace(/\n/g, '\n  ')}\n\n`
      + `::: details "D"\n${inner}\n:::\n\nA[^n]\n\n[^n]: t\n\n  ${inner.replace(/\n/g, '\n  ')}\n`
    const { html, diagnostics } = renderWithDiagnostics(source, withExtensions(details(), tableChart()))
    expect(diagnostics).toEqual([])
    expect(configs(html).map((config) => config.type)).toEqual(['bar', 'line', 'line', 'line', 'line'])
    expect(html).toContain('<blockquote>\n  <figure class="chart-figure">\n    <div class="chart"')
  })

  it('reads the value of a snippet use', () => {
    expect(configs(run('{$n}: 5\n\n' + table('chart=bar', '{{ $n }}')).html)[0]?.data.datasets[0]?.data).toEqual([5])
  })

  it('draws from a tree whose nodes have host ids', () => {
    const tree = parse(`${table('chart=bar')}\nText\n`)
    tree.children[0]!.id = 'n1'
    const { html, diagnostics } = renderWithDiagnostics(tree, tableChart())
    expect(diagnostics).toEqual([])
    expect(configs(html)).toHaveLength(1)
  })

  it('keeps a chart table in a cell of another one as a table', () => {
    const tree = parse(table('chart=bar'))
    const outer = tree.children[0]!
    const body = outer.type === 'table' ? outer.children[1]! : outer
    const row = body.type === 'table_body' ? body.children[0] : undefined
    if (row?.type !== 'table_row') throw new Error('no row')
    row.children[1]!.children = parse(table('chart=pie')).children as never
    const { html, diagnostics } = renderWithDiagnostics(tree, tableChart())
    expect(html).toBe(render(tree))
    expect(diagnostics.map((entry) => entry.code)).toEqual(['extension-fallback-rendered'])
  })

  it('reads the value of a snippet use under roundtrip too', () => {
    expect(configs(run(`{$n}: 5\n\n${table('chart=bar', '{{ $n }}')}`, {}, { roundtrip: true }).html)[0]!.data.datasets[0]!.data).toEqual([5])
  })

  it('refuses options it does not know', () => {
    expect(() => tableChart({ table: 'hidden' as never })).toThrow('table')
    expect(() => tableChart({ colour: 'red' } as never)).toThrow('colour')
    expect(() => tableChart({ build: 1 as never })).toThrow('build')
    expect(() => tableChart({ summary: 1 as never })).toThrow('summary')
  })
})

describe('caption, id and cross-reference', () => {
  const numbered = 'See </#a> and </#b>.\n\n> {#a .wide chart=bar lang=fr}\n> |= a |= b |\n> | x | 1 |\n> ^ Table #: One *b*[^n]\n\n'
    + '{#b chart=pie}\n|= a |= b |\n| x | 1 |\n^ Table #: Two\n\n{#c}\n| x |\n^ Table #: Three\n\n[^n]: note\n'

  it('keeps the numbers, the links and the notes, with each id once', () => {
    const { html, diagnostics } = run(numbered)
    expect(diagnostics).toEqual([])
    expect(html).toContain('See <a href="#a">Table 1</a> and <a href="#b">Table 2</a>.')
    expect(html).toContain('<figcaption>Table 1: One <strong>b</strong><a id="fnref1"')
    expect(html).toContain('aria-label="Table 1: One b"')
    expect(html).toContain('<caption>Table 3: Three</caption>')
    const ids = [...html.matchAll(/ id="([^"]*)"/g)].map((found) => found[1])
    expect(ids).toEqual(['a', 'fnref1', 'b', 'c', 'fn1'])
  })

  it('puts the language on the figure and leaves the classes on the table', () => {
    const { html } = run(numbered)
    expect(html).toContain('<figure id="a" class="chart-figure" lang="fr">')
    expect(html).toContain('<table class="wide" chart="bar">')
  })

  it('maps the id prefix onto the figure and its links', () => {
    const { html } = run(numbered, {}, { idPrefix: 'u-' })
    expect(html).toContain('<figure id="u-a"')
    expect(html).toContain('href="#u-a"')
  })

  it('keeps an id and a caption inside an include, and names the file of a refused cell', () => {
    const text = `${table('#i chart=bar')}^ Table #: I\n\n${table('chart=bar', 'bad')}`
    const { html, diagnostics } = run('See </#i>\n\n{{ x.crv }}\n', {}, { includes: () => ({ id: 'x.crv', text }) })
    expect(html).toContain('<a href="#i">Table 1</a>')
    expect(html).toContain('<figure id="i" class="chart-figure">\n  <figcaption>Table 1: I</figcaption>')
    expect(diagnostics).toMatchObject([{ file: 'x.crv', includedBy: [{ range: { startOffset: 11, endOffset: 22 } }] }])
    const { startOffset, endOffset } = diagnostics[0]!.range!
    expect(text.slice(startOffset, endOffset)).toContain('bad')
  })
})

describe('refusals', () => {
  const head = '|= a |= b |= c |\n'
  it.each([
    ['an unknown type', '{chart=radar}\n|= a |= b |\n| x | 1 |\n', 'the chart type is not one of bar, line, pie', '{chart=radar}'],
    ['no type', '{chart}\n|= a |= b |\n| x | 1 |\n', 'the chart type is not one of bar, line, pie', '{chart}'],
    ['a non-numeric cell', '{chart=bar}\n|= a |= b |\n| x | many |\n', 'row 2, column 2 is not a plain number', ' many '],
    ['a grouped number', '{chart=bar}\n|= a |= b |\n| x | 1,200 |\n', 'row 2, column 2 is not a plain number', ' 1,200 '],
    ['a percentage', '{chart=bar}\n|= a |= b |\n| x | 12 % |\n', 'row 2, column 2 is not a plain number', ' 12 % '],
    ['a leading zero', '{chart=bar}\n|= a |= b |\n| x | 007 |\n', 'row 2, column 2 is not a plain number', ' 007 '],
    ['an exponent', '{chart=bar}\n|= a |= b |\n| x | 1e3 |\n', 'row 2, column 2 is not a plain number', ' 1e3 '],
    ['an edited number', '{chart=bar}\n|= a |= b |\n| x | {-1-}{+2+} |\n', 'row 2, column 2 is not a plain number', ' {-1-}{+2+} '],
    ['an empty cell', `{chart=bar}\n${head}| x | 1 | 2 |\n| y |  | 3 |\n`, 'row 3, column 2 is empty', ' '],
    ['a column span', `{chart=bar}\n${head}| x | 7 | < |\n`, 'row 2, column 2 is a merged cell', ' 7 '],
    ['a row span', '{chart=bar}\n|= a |= b |\n| x | 1 |\n| ^ | 2 |\n', 'row 2, column 1 is a merged cell', ' x '],
    ['a label without text', '{chart=bar}\n|= a |= b |\n| :ny: | 1 |\n', 'row 2, column 1 has no text for the chart', ' :ny: '],
    ['a series name without text', '{chart=bar}\n|= a |=  |\n| x | 1 |\n', 'row 1, column 2 has no text for the chart', '= '],
    ['no header row', '{chart=bar}\n| x | 1 |\n', 'the table has no header row', '{chart=bar}'],
    ['two header rows', '{chart=bar}\n|= a |= b |\n|= c |= d |\n| x | 1 |\n', 'the table has more than one header row', '|= c |= d |'],
    ['no data column', '{chart=bar}\n|= a |\n| x |\n', 'the table has no data column', '|= a |'],
    ['no data row', '{chart=bar}\n|= a |= b |\n', 'the table has no data row', '{chart=bar}'],
    ['a short row', `{chart=bar}\n${head}| x | 1 |\n`, 'row 2 has another number of cells than the header row', '| x | 1 |'],
    // C2-X-091: the first cell or row in document order, whatever condition it breaks.
    ['a bad number above a merged cell', '{chart=bar}\n|= a |= b |\n| x | TBD |\n| y | < |\n', 'row 2, column 2 is not a plain number', ' TBD '],
    ['a bad number above a second header row', '{chart=bar}\n|= a |= b |\n| x | TBD |\n|= c |= d |\n', 'row 2, column 2 is not a plain number', ' TBD '],
    ['a merged cell above a short row', `{chart=bar}\n${head}| x | 1 | < |\n| y | 1 |\n`, 'row 2, column 2 is a merged cell', ' 1 '],
    ['a short row above a bad number', `{chart=bar}\n${head}| y | 1 |\n| x | no | 1 |\n`, 'row 2 has another number of cells than the header row', '| y | 1 |'],
    ['a second pie column', `{chart=pie}\n${head}| x | 1 | 2 |\n`, 'row 1, column 3 is a second data column of a pie chart', '= c'],
  ])('keeps a table with %s and names the place', (_name, source, reason, place) => {
    const { html, diagnostics } = run(source)
    expect(html).toBe(render(source))
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ code: 'extension-fallback-rendered', severity: 'warning', channel: 'render-loss',
      message: `carve.tableChart kept the table without a chart: ${reason}` })
    const { startOffset, endOffset } = diagnostics[0]!.range!
    expect(source.slice(startOffset, endOffset).startsWith(place)).toBe(true)
  })

  it('writes a refused table in a quote and a list as the core does', () => {
    const source = `> ${table('chart=bar', 'no').trimEnd().replace(/\n/g, '\n> ')}\n\n- a\n\n  ${table('chart=bar', 'no').trimEnd().replace(/\n/g, '\n  ')}\n`
    expect(run(source).html).toBe(render(source))
    expect(run(source, {}, { sourceLines: true }).html).toBe(render(source, { sourceLines: true }))
  })

  it('C2-X-091: reads the text of a snippet use whose definition has a language', () => {
    for (const settings of [{}, { roundtrip: true }]) {
      expect(run('{$n :de}: 5\n\n{chart=bar}\n|= a |= b |\n| x | {{ $n }} |\n', {}, settings).html).toContain('"data":[5]')
      expect(run('{chart=bar}\n|= a |= b |\n| x | [5]{:de} |\n', {}, settings).html).not.toContain('chart-figure')
    }
  })

  it('counts a header row of the body', () => {
    const source = '{chart=bar body-rows=0 body-header-rows=1}\n|= a |= b |\n| x | 1 |\n'
    expect(run(source).html).toBe(render(source))
    expect(run(source).diagnostics.map((entry) => entry.message)).toEqual([
      'carve.tableChart kept the table without a chart: the table has more than one header row'])
  })

  it('names the row of a header that is not the first row', () => {
    const source = '{chart=pie header-rows=0 body-rows="1,1" body-header-rows="0,1"}\n| x | 1 | 2 |\n|= a |= b |= c |\n'
    expect(run(source).diagnostics.map((entry) => entry.message)).toEqual([
      'carve.tableChart kept the table without a chart: row 2, column 3 is a second data column of a pie chart'])
  })

  it('reports the first bad cell only, and draws the other tables', () => {
    const { html, diagnostics } = run(`{chart=bar}\n|= a |= b |\n| x | no |\n| y | no |\n\n${table('chart=bar')}`)
    expect(diagnostics.map((entry) => entry.path)).toEqual(['/children/0/slots/table/0/children/1/children/0/children/1'])
    expect(configs(html)).toHaveLength(1)
  })

  it('keeps a panel of a figure group, whose number belongs to the table', () => {
    const source = `::: figure\n${table('#p chart=bar')}^ (a) P\n\n${table('chart=bar')}^ (b) Q\n:::\n^ Figure #: G\n`
    expect(run(source).html).toBe(render(source))
    expect(run(source).diagnostics).toEqual([])
  })

  it('reports a table where it is written, in the order of the other losses', () => {
    const bad = table('chart=bar', 'no')
    expect(run(`Text\n\n[^n]: Note\n\n${bad.replace(/^/gm, '  ').trimEnd()}\n`, {}, { strictLosses: true })).toMatchObject({ diagnostics: [] })
    expect(run(`[x](javascript:1)\n\n${bad}`).diagnostics.map((entry) => entry.code)).toEqual(['destination-denied', 'extension-fallback-rendered'])
  })

  it('checks the table that a later transform leaves', () => {
    const cut = { name: 'x.cut', version: '1', props: {}, slots: {}, children: 'none' as const, documentTransform: { transform: (view: DocumentNode) => {
      const chartNode = view.children[0]!
      const drawn = chartNode.type === 'block_extension' ? chartNode.slots?.['table']?.[0] : undefined
      if (drawn?.type !== 'table') throw new Error('no chart')
      const body = drawn.children[1]!
      const row = body.type === 'table_body' ? body.children[0] : undefined
      if (row?.type !== 'table_row') throw new Error('no row')
      row.children.pop()
      return view
    } } }
    const { extensions = [], renderers = {} } = tableChart()
    const { html, diagnostics } = renderWithDiagnostics('{chart=bar}\n|= a |= b |\n| x | 1 |\n| y | 2 |\n', { extensions: [...extensions, cut], renderers })
    expect(html).not.toContain('<script')
    expect(diagnostics.map((entry) => entry.message)).toEqual([
      'carve.tableChart kept the table without a chart: row 2 has another number of cells than the header row'])
  })

  it('counts as a loss for strictLosses, allowLosses and a diff', () => {
    const source = table('chart=bar', 'no')
    const allowed: RenderOptions = { ...tableChart(), strictLosses: true, allowLosses: ['extension-fallback-rendered'] }
    expect(run(source, {}, { strictLosses: true })).toMatchObject({ html: '', diagnostics: [{ severity: 'error' }] })
    expect(renderWithDiagnostics(source, allowed)).toMatchObject({ html: render(source), diagnostics: [] })
    expect(() => renderDiff(parse(source), parse(source), { ...tableChart(), strictLosses: true })).toThrow('extension-fallback-rendered')
    expect(renderDiff(parse(source), parse(source), allowed)).toBe(render(source))
  })
})

describe('static mode', () => {
  it('hands the configuration to the build function', () => {
    const seen: string[] = []
    const html = run(ISSUE, { build: (source) => { seen.push(source); return '<svg></svg>' } }, { mode: 'static' }).html
    expect(seen).toEqual([JSON_TEXT])
    expect(html).toBe(run(ISSUE).html.replace(SCRIPT, '<svg></svg>'))
  })

  it('writes the core table and reports the loss without one', () => {
    const { html, diagnostics } = run(ISSUE, {}, { mode: 'static' })
    expect(html).toBe(render(ISSUE))
    expect(diagnostics.map((entry) => [entry.code, entry.path])).toEqual([['extension-fallback-rendered', '/children/0']])
  })
})

describe('without the extension', () => {
  const source = `${ISSUE}\n${table('chart=bar', 'no')}\nSee </#sales>\n`
  const { extensions } = tableChart()

  it('leaves the core output, the format, the tree and the exports as they are', () => {
    expect(render(ISSUE)).toBe(['<table id="sales" chart="bar">', '  <caption>Sales by region</caption>', indented(ROWS, 2),
      '</table>'].join('\n'))
    expect(render('| x | 1 |\n', tableChart())).toBe(render('| x | 1 |\n'))
    expect(format(source, { extensions })).toBe(format(source))
    expect(parse(source, { extensions })).toEqual(parse(source))
    for (const target of EXPORT_TARGETS) {
      expect(exportTo(target, parse(source, { extensions }), { extensions })).toEqual(exportTo(target, parse(source)))
    }
  })

  it('does not change the tree it renders', () => {
    const tree = parse(source)
    const before = JSON.stringify(tree)
    render(tree, tableChart())
    expect(JSON.stringify(tree)).toBe(before)
  })
})

describe('untrusted cells', () => {
  function cells(label: string, series: string): string {
    return `{chart=bar}\n|= a |= ${series} |\n| ${label} | 1 |\n`
  }

  it.each([
    ['a script end tag', '</script><img src=x onerror=alert(1)>'],
    ['an upper case end tag', '</SCRIPT >'],
    ['a comment opener', '<!--<script>'],
    ['quotes and a backslash', `"'\\\\"`],
    ['a prototype key', '__proto__'],
    ['a constructor key', 'constructor'],
    ['control characters', 'a\u0001\u007f\u0085b'],
    ['line separators', 'a\u2028\u2029b'],
  ])('keeps %s as data', (_name, value) => {
    const { html } = run(cells(value, value), {}, { smartTypography: false })
    const plain = value.replace('\\\\', '\\')
    expect(configs(html)).toEqual([{ type: 'bar', data: { labels: [plain], datasets: [{ label: plain, data: [1] }] } }])
    const [before, rest = ''] = html.split('<script type="application/json">')
    const end = rest.indexOf('</script></div>')
    expect(rest.slice(0, end)).not.toMatch(/<\/|<!--/)
    expect(before + rest.slice(end + 9)).not.toMatch(/<script|<img|<!--/i)
  })

  it('leaves out the bidirectional controls, as the cells of the table do', () => {
    const { html } = run(cells('a\u202eb\u2066c', 'd\u2069e'))
    expect(html).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/)
    expect(configs(html)[0]?.data).toEqual({ labels: ['abc'], datasets: [{ label: 'de', data: [1] }] })
  })

  it('escapes a caption in the accessible name', () => {
    const { html } = run(`${table('chart=bar')}^ "><script>alert(1)</script>\n`, {}, { smartTypography: false })
    expect(html).toContain('aria-label="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"')
  })

  it('holds the profiles and the URL policy', () => {
    const source = `${table('#z chart=bar')}^ Table #: [C](javascript:alert)\n`
    for (const profile of ['comment', 'minimal'] as const) {
      expect(run(source, {}, { profile }).html).toBe(render(source, { profile }))
    }
    const linked = run('{chart=bar}\n|= a |= b |\n| [x](javascript:alert) | 1 |\n', {}, { profile: 'article' })
    expect(linked.html).not.toContain('javascript')
    expect(linked.diagnostics.map((entry) => entry.code)).toContain('destination-denied')
  })
})

it('reads each cell a fixed number of times', () => {
  function reads(rows: number, columns: number): number {
    const tree = parse('{chart=bar}\n|' + '= h |'.repeat(columns) + '\n' + ('|' + ' 1 |'.repeat(columns) + '\n').repeat(rows))
    let count = 0
    const table = tree.children[0]!
    if (table.type !== 'table') throw new Error('no table')
    for (const group of table.children) for (const row of group.type === 'comment' ? [] : group.children) if (row.type === 'table_row') {
      for (const cell of row.children) {
        const children = cell.children
        Object.defineProperty(cell, 'children', { enumerable: true, configurable: true, get: () => { count++; return children } })
      }
    }
    render(tree, tableChart())
    return count
  }
  const small = reads(10, 10)
  expect(reads(40, 10)).toBeLessThan(small * 5)
  expect(reads(10, 40)).toBeLessThan(small * 5)
})

it('runs beside another document transform', () => {
  const html = render(`# H\n\n${ISSUE}`, withExtensions(headingNumbers(), tableChart()))
  expect(html).toContain('<figure id="sales" class="chart-figure">')
})
