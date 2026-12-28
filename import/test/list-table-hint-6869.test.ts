import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { importDocument, type ImportOptions } from '../src/index.ts'
import { importDocument as coreImport } from '../../public/import.ts'

const HINT = 'The blocks in the cells of this table were flattened; the import option listTable (--list-table) keeps them'
const LIST = '<table><tr><th>A</th></tr><tr><td><ul><li>x</li><li>y</li></ul></td></tr></table>'
const hints = (input: string, options: Partial<ImportOptions> = {}): (string | undefined)[] =>
  importDocument(input, { from: 'html', ...options }).diagnostics.filter((entry) => entry.message === HINT).map((entry) => entry.path)

describe('a flattened table names the option that keeps its blocks (carve-js#6869)', () => {
  it('says it once, on the first flattened cell, and keeps the record of C2-W-117', () => {
    const { source, diagnostics } = importDocument(LIST, { from: 'html' })
    const cell = '/children/0/children/1/children/0/children/0'
    expect(source).toBe('|= A |\n| x y |\n')
    expect(diagnostics.map((entry) => [entry.code, entry.path])).toEqual(['', '/children/0/children/0',
      '/children/0/children/0/children/0', '/children/0/children/1', '/children/0/children/1/children/0']
      .map((path) => ['structure-unspellable', cell + path]))
    expect(hints(LIST)).toEqual([cell])
    expect(coreImport(LIST, { from: 'html' }).diagnostics).toEqual(diagnostics)
  })
  it.each([
    ['two paragraphs', '<p>x</p><p>y</p>'], ['a code block', '<pre><code>x</code></pre>'], ['a heading', '<h2>x</h2>'],
    ['a quote', '<blockquote><p>x</p></blockquote>'], ['a description list', '<dl><dt>a</dt><dd>b</dd></dl>'],
    ['a nested table', '<table><tr><td><ul><li>n</li></ul></td></tr></table>'],
  ])('one message for a table with %s in two cells', (_, cell) => {
    expect(hints(`<table><tr><td>${cell}</td><td>${cell}</td></tr></table>`)).toEqual(['/children/0/children/0/children/0/children/0'])
  })
  it('one message for each table, in a container too', () => {
    expect(hints(`${LIST}<blockquote>${LIST}</blockquote>`)).toEqual([
      '/children/0/children/1/children/0/children/0', '/children/1/children/0/children/1/children/0/children/0'])
  })
  it('skips a paragraph cell, which the option does not keep', () => {
    expect(hints('<table><tr><td><p>x</p></td></tr></table>')).toEqual([])
    expect(hints('<table><tr><td><p>x</p></td><td><ul><li>y</li></ul></td></tr></table>'))
      .toEqual(['/children/0/children/0/children/0/children/1'])
  })
  it('names the first cell where a row span is reported before it, and no table in a caption', () => {
    expect(hints('<table><tr><td><h2>a</h2></td><td rowspan=2><h2>b</h2></td></tr><tr><td><h2>c</h2></td></tr></table>'))
      .toEqual(['/children/0/children/0/children/0/children/0'])
    // The writer reports the scope of the outer cell, not the cell.
    expect(hints('<table><tr><th scope=rowgroup><table><tr><td><h2>a</h2></td></tr></table></th>'
      + '<td><h2>b</h2></td></tr></table>')).toHaveLength(1)
    expect(hints('<table><caption><table><tr><td><h2>a</h2></td></tr></table></caption><tr><td>b</td></tr></table>')).toEqual([])
  })
  it('the command that prints the message reads the flag', () => {
    const cli = join(import.meta.dirname, '../src/cli.ts')
    const file = join(mkdtempSync(join(tmpdir(), 'carve-6869-')), 'a.html')
    writeFileSync(file, LIST)
    const result = spawnSync(process.execPath, [cli, '--from', 'html', '--list-table', file], { encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('::: list-table')
  })
  it('says nothing with the option on, or where the option is refused', () => {
    expect(hints(LIST, { listTable: true })).toEqual([])
    expect(hints(LIST, { from: 'gfm' })).toEqual([])
    expect(hints('[table][tr][td][list][*]x[*]y[/list][/td][/tr][/table]', { from: 'bbcode' })).toEqual([])
  })
})
