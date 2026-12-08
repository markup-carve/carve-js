import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const main = join(import.meta.dirname, '../main.ts')

function cli(input: string, ...args: string[]): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, 'import', '--from=html', ...args], { input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const lost = (field: string): string => `<stdin>: warning field-unspellable Carve source cannot spell the document ${field}\n`
const scope = '<table><tr><th>A</th><th scope="row">B</th></tr><tr><td>1</td><td>2</td></tr></table>'

describe('C2-T-034: a document lang or dir never refuses an import alone (carve#7545)', () => {
  const page = '<!doctype html>\n<html lang="de"><head><title>T</title></head><body><p>y</p></body></html>\n'

  it('imports a whole page and reports each loss', () => {
    expect(cli(page)).toEqual({ status: 0, stdout: 'y\n', stderr:
      '<stdin>:1:1: warning import-element-dropped Doctype dropped\n' +
      '<stdin>:2:17: warning import-element-dropped HTML head dropped\n' + lost('lang') })
  })

  it.each([
    ['<html dir="rtl"><body><p>y</p></body></html>', lost('dir')],
    ['<body lang="de" dir="ltr"><p>y</p></body>', lost('lang') + lost('dir')],
    ['<html lang="en"><body lang="de"><p>y</p></body></html>', lost('lang')],
    ['<html lang="en" dir="rtl"><body lang="de" dir="ltr"><p>y</p></body></html>', lost('lang') + lost('dir')],
  ])('imports %s', (html, stderr) => {
    expect(cli(html)).toEqual({ status: 0, stdout: 'y\n', stderr })
  })

  it('fails the file under --strict-losses', () => {
    const result = cli('<html lang="de"><body><p>y</p></body></html>', '--strict-losses')
    expect([result.status, result.stdout]).toEqual([1, ''])
    expect(result.stderr).toMatch(/^carve\[render-loss\]:/)
  })

  it('reports nothing for an allowed code', () => {
    for (const strict of [[], ['--strict-losses']]) {
      expect(cli('<html lang="en"><body><p>y</p></body></html>', '--allow-loss', 'field-unspellable', ...strict))
        .toEqual({ status: 0, stdout: 'y\n', stderr: '' })
    }
  })

  it('C2-T-034 (carve#7524): writes the nearest source for another writer loss too', () => {
    expect(cli(`<html lang="de"><body>${scope}</body></html>`)).toEqual({ status: 0,
      stdout: '{body-rows=1 body-header-rows=1}\n| A | B |\n| 1 | 2 |\n', stderr: lost('lang') +
        '<stdin>: warning field-unspellable Carve source cannot spell the field scope of a table_cell node here\n' })
  })
})
