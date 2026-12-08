import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import cliData from '../../data/cli.json' with { type: 'json' }
import packageJson from '../../package.json' with { type: 'json' }
import { CarvePreservationError } from '../../src/table-preservation.ts'
import { CarveReversiblePatchError } from '../../src/reversible-tree-patch.ts'
import { ImportLimitError } from '../../import/src/index.ts'
import { upgrade } from '../../public/upgrade.ts'
import { COMMANDS, FLAGS, help, parseArgs, UsageError } from '../flags.ts'
import { classifyCliError, type CliCategory } from '../run.ts'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')

function cli(args: string[], input = '', cwd = root): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

interface UpgradeReport {
  schemaVersion: number
  notices: { entry: string }[]
  files: { records: { class: string, status?: string, range?: { startOffset: number, endOffset: number } }[] }[]
}

function isReport(value: unknown): value is UpgradeReport {
  return typeof value === 'object' && value !== null && 'files' in value && Array.isArray(value.files)
}

function bare(type: { prototype: object }): unknown {
  return Object.create(type.prototype)
}

describe('carve-js#6406: the command line surface', () => {
  it('C2-T-040: the errors the table names have their category; any other error has none', () => {
    expect(classifyCliError(bare(CarveReversiblePatchError))).toEqual({ category: 'ast-json-invalid', status: 2 })
    expect(classifyCliError(bare(CarvePreservationError))).toEqual({ category: 'render-loss', status: 1 })
    expect(classifyCliError(bare(ImportLimitError))).toEqual({ category: 'import-input-invalid', status: 2 })
    expect(classifyCliError(new TypeError('a defect'))).toBeNull()
    expect(classifyCliError('thrown text')).toBeNull()
  })

  it('C2-T-040: the categories of the program are the rows of data/cli.json', () => {
    const categories: Record<CliCategory, true> = {
      'render-loss': true, 'writer-refused': true, 'merge-conflict': true, 'import-tree-invalid': true,
      'include-unresolved': true, 'flatten-changed': true, usage: true, 'input-unreadable': true, 'input-invalid': true,
      'ast-json-invalid': true, 'import-input-invalid': true, 'output-unwritable': true,
    }
    expect(Object.keys(categories).sort()).toEqual(cliData.categories.map((row) => row.name).sort())
  })

  it('C2-T-003: the flags beyond the catalog on its commands are the engine_flags rows naming carve-js', () => {
    const catalog = new Set(cliData.flags.map((row) => row.name))
    const specified = new Set<string>(cliData.commands.filter((row) => row.specified).map((row) => row.name))
    const extra = FLAGS.filter((flag) => !catalog.has(flag.name) && flag.commands.some((command) => specified.has(command)))
      .map((flag) => flag.name).sort()
    const own = cliData.engine_flags.filter((row) => row.engines.includes('carve-js')).map((row) => row.name).sort()
    expect(extra).toEqual(own)
    for (const name of ['abbreviations', 'quote-locale', 'strip-authored-style', 'xhtml']) {
      expect(() => parseArgs(['render', `--${name}`]), name).toThrow(UsageError)
      expect(() => parseArgs(['import', '--from', 'gfm', `--${name}`]), name).toThrow(UsageError)
    }
  })

  it('C2-T-008, C2-T-081: -h and -V on every command, and the version line names the engine', () => {
    const { version } = packageJson
    for (const command of COMMANDS) {
      expect(parseArgs([command, '-h']), command).toMatchObject({ command, help: true })
      expect(parseArgs([command, '-V']), command).toMatchObject({ command, version: true })
      expect(help(command), command).toContain(`carve ${command}`)
    }
    const usage = cli(['lint', '-h'])
    expect([usage.status, usage.stderr]).toEqual([0, ''])
    expect(cli(['fix', '-V'])).toEqual({ status: 0, stdout: `carve-js ${version}\n`, stderr: '' })
  })

  it('C2-T-049: fix is its own command with the flags of lint but --fix', () => {
    expect(help('fix')).toMatch(/^Usage: carve fix /)
    expect(help('fix')).not.toMatch(/^ {2}--fix$/m)
    expect(help('fix')).toMatch(/^ {2}--rules <json>$/m)
    for (const flag of ['--fix', '--no-fix']) {
      expect(() => parseArgs(['fix', flag]), flag).toThrow('unknown flag')
      expect(() => parseArgs(['fix', flag]), flag).toThrow('for fix')
    }
    expect(() => parseArgs(['fix', '--json'])).toThrow('fix writes the source on standard output')
    expect(parseArgs(['fix', '-w', 'a.crv'])).toMatchObject({ command: 'fix', values: { fix: true, write: true } })
    expect(cli(['fix'], '**b**\n')).toEqual({ status: 0, stdout: '*b*\n', stderr: '<stdin>: fixed markdown-strong-double-star 1\n' })
  })

  it('C2-T-007: a command word is the command even when a file of that name exists', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'carve-6406-'))
    for (const name of ['render', 'lint', 'fix', 'diff']) writeFileSync(join(cwd, name), 'x\n')
    expect(cli(['lint'], 'a\n', cwd)).toEqual({ status: 0, stdout: '', stderr: '' })
    expect(cli(['diff'], '', cwd).stderr).toBe('carve[usage]: diff takes two files\n')
  })

  it('C2-T-039: the bracket prefix is written only for a category of C2-T-040', () => {
    const blocked = cli(['upgrade', '--force'], '. q\n1. [1]:\n\n{valigns=top,bottom widths=40}\n| a | b | c |\n')
    expect(blocked.stderr).toContain('carve: --force cannot override the HTML check\n')
    for (const line of blocked.stderr.split('\n').filter((entry) => entry.startsWith('carve['))) {
      const category = /^carve\[([^\]]+)\]:/.exec(line)?.[1]
      expect(cliData.categories.map((row) => row.name), line).toContain(category)
    }
  })

  it('carve upgrade --json: byte ranges, kebab-case values, schemaVersion and the notice in the JSON', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'carve-6406-'))
    const source = 'é ü a [link^[note]](/url) b\n~~~ js "a`b"\nx\n~~~\n'
    const file = join(cwd, 'old.crv')
    writeFileSync(file, source)
    const done = cli(['upgrade', '--json', file])
    expect(done.stderr).toBe('')
    const report: unknown = JSON.parse(done.stdout)
    if (!isReport(report)) throw new Error(`no upgrade report: ${done.stdout}`)
    expect(report.schemaVersion).toBe(1)
    expect(report.notices.map((notice) => notice.entry)).toEqual(['U-079'])
    const records = report.files[0]?.records ?? []
    expect(records.some((record) => record.range !== undefined)).toBe(true)
    const library: unknown = JSON.parse(JSON.stringify(upgrade(source).records))
    expect(records).toEqual(library)
    for (const record of records) {
      expect(record.class).toMatch(/^[a-z]+(-[a-z]+)*$/)
      if (record.status !== undefined) expect(record.status).toMatch(/^[a-z]+(-[a-z]+)*$/)
      if (record.range !== undefined) expect(record.range.endOffset).toBeLessThanOrEqual(Buffer.byteLength(source))
    }
  })

  it('carve upgrade --migrate --json: a range after a respelled reference counts the bytes of the input file', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'carve-6406-'))
    const tail = 'a [link^[note]](/url) b\n~~~ js "a`b"\nx\n~~~\n'
    const prefix = '[FOO  BAR][]\n\n[Foo Bar]: /u\n\n'
    const rangeOf = (name: string, text: string): unknown => {
      writeFileSync(join(cwd, name), text)
      const report: unknown = JSON.parse(cli(['upgrade', '--migrate', '--json', join(cwd, name)]).stdout)
      if (!isReport(report)) throw new Error('no upgrade report')
      return report.files[0]?.records.find((record) => record.class === 'mismatch')?.range
    }
    const shift = Buffer.byteLength(prefix)
    expect(rangeOf('with.crv', prefix + tail)).toEqual({ startOffset: shift, endOffset: shift + Buffer.byteLength('a [link^[note]](/url) b') })
    expect(rangeOf('without.crv', tail)).toEqual({ startOffset: 0, endOffset: Buffer.byteLength('a [link^[note]](/url) b') })
  })
})
