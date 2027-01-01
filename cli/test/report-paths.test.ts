import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseArgs, UsageError } from '../flags.ts'

const main = join(import.meta.dirname, '../main.ts')
const posix = process.platform !== 'win32'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'carve-report-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'a.html'), '<p>a<script>x</script></p>\n')
  writeFileSync(join(dir, 'b.crv'), 'b\n')
  writeFileSync(join(dir, 'c.crv'), 'c\n')
  mkdirSync(join(dir, 'sub'))
  return dir
}

function linked(): string {
  const dir = temp()
  mkdirSync(join(dir, 'deep/er'), { recursive: true })
  linkSync(join(dir, 'b.crv'), join(dir, 'hard'))
  for (const [target, name] of [['b.crv', 'blnk'], ['blnk', 'blnk2'], ['out', 'lnk'], ['lnk', 'lnk2'], ['sub/new', 'far'],
    ['deep/er', 'dir'], ['dir/../new', 'up'], ['loop2', 'loop'], ['loop', 'loop2']] as const) symlinkSync(target, join(dir, name))
  return dir
}

function cli(dir: string, args: readonly string[]) {
  return spawnSync(process.execPath, [main, ...args], { cwd: dir, input: '', encoding: 'utf8' })
}

function snapshot(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
    .map((name) => lstatSync(join(dir, name)).isFile() ? `${name}: ${readFileSync(join(dir, name), 'utf8')}` : name)
}

function expectRefused(dir: string, runs: readonly (readonly string[])[]): void {
  const before = snapshot(dir)
  for (const args of runs) {
    const { status, stdout, stderr } = cli(dir, args)
    expect([args, status, stdout, stderr.slice(0, 14)]).toEqual([args, 2, '', 'carve[usage]: '])
    expect(snapshot(dir)).toEqual(before)
  }
}

describe('C2-T-015, C2-T-053: a report path that names another file of the run', () => {
  it('is refused where it is an input, however spelled', () => {
    const dir = temp()
    expectRefused(dir, [
      ['import', '--from', 'html', '--strict-losses', '--report-losses', 'a.html', 'a.html'],
      ['render', '--report-losses', join(dir, 'b.crv'), 'b.crv'],
      ['render', '--report-includes', 'sub/../c.crv', 'b.crv', 'c.crv'],
      ['ast', '--report-includes', 'b.crv', 'b.crv'],
      ['diagnostics', '--report-includes', './b.crv', 'b.crv'],
      ['render', '--report-losses', 'missing.crv', 'missing.crv'],
    ])
  })

  it.runIf(posix)('is refused behind links, whether or not the file exists', () => {
    const dir = linked()
    const at = (path: string): string => `${dir}/${path}`
    const refused = (): void => {
      for (const [report, input, output] of [['blnk2', 'b.crv'], ['b.crv', 'blnk'], ['hard', 'b.crv'], ['lnk2', 'b.crv', 'out'],
        ['out', 'b.crv', 'lnk'], ['far', 'b.crv', 'sub/new'], ['up', 'b.crv', 'deep/new']] as const) {
        const args = ['render', at(input), ...output === undefined ? [] : ['-o', at(output)]]
        for (const flag of ['--report-losses', '--report-includes']) {
          expect(() => parseArgs([...args, flag, at(report)]), `${flag} ${report}`).toThrow(UsageError)
        }
      }
      expectRefused(dir, [['render', 'b.crv', '--report-includes', 'out', '--report-losses', 'lnk']])
    }
    refused()
    writeFileSync(at('out'), 'old\n')
    refused()
  })

  it('leaves other paths alone, an output that is an input included', () => {
    const dir = temp()
    for (const args of [['-o', 'b.crv', '--report-losses', 'r.json'], ['--report-losses', '-', '--report-includes', '-'],
      ['--report-losses', 'r.json', '--report-includes', 'i.json']]) expect([args, cli(dir, ['render', 'b.crv', ...args]).status]).toEqual([args, 0])
    expect(existsSync(join(dir, 'i.json'))).toBe(true)
  })

  it.runIf(posix)('compares neither devices nor open streams by file, and ends in a loop of links', () => {
    const dir = linked()
    expect(cli(dir, ['render', 'b.crv', '-o', '/dev/null', '--report-losses', '/dev/null']).status).toBe(2)
    symlinkSync('/dev/null', join(dir, 'null'))
    expect(cli(dir, ['render', 'b.crv', '-o', 'null', '--report-losses', '/dev/null']).status).toBe(0)
    const log = openSync(join(dir, 'log'), 'w')
    const args = [main, 'render', 'b.crv', '-o', '/dev/stdout', '--report-losses', '/dev/stderr']
    try { expect(spawnSync(process.execPath, args, { cwd: dir, stdio: ['ignore', log, log] }).status).toBe(0) } finally { closeSync(log) }
    const loop = cli(dir, ['render', 'b.crv', '--report-losses', 'loop'])
    expect([loop.status, loop.stderr.slice(0, 25)]).toEqual([2, 'carve[output-unwritable]:'])
  })
})

describe('C2-T-015: a report path that leads to a file an include read', () => {
  function including(): string {
    const dir = temp()
    for (const [name, text] of [['main.crv', 'a\n\n{{ child.crv }}\n'], ['child.crv', 'b\n'], ['deep.crv', '{{ sub/mid.crv }}\n'],
      ['sub/mid.crv', '{{ leaf.crv }}\n'], ['sub/leaf.crv', 'c\n'], ['losing.crv', '{{ child.crv }}\n\n`<i>`{=html}\n'],
    ] as const) writeFileSync(join(dir, name), text)
    return dir
  }

  it.each([
    [['render', '--report-includes', 'child.crv', 'main.crv']],
    [['render', '--report-losses', 'child.crv', 'main.crv']],
    [['render', '--report-losses', 'r.json', '--report-includes', 'child.crv', 'main.crv']],
    [['render', '--report-losses', './sub/../child.crv', 'main.crv', '-o', 'out.html']],
    [['render', '--to', 'markdown', '--report-losses', 'child.crv', 'main.crv']],
    [['render', '--strict-losses', '--report-losses', 'child.crv', 'losing.crv']],
    [['ast', '--report-includes', 'child.crv', 'main.crv']],
    [['ast', '--view', 'render', '--report-includes', 'child.crv', 'main.crv']],
    [['diagnostics', '--report-includes', 'child.crv', 'main.crv']],
    [['render', '--report-losses', 'sub/leaf.crv', 'deep.crv']],
    [['render', '--report-includes', 'sub/mid.crv', 'deep.crv']],
    // The run stops at the first input, so it never looks for the second.
    [['render', '--report-losses', 'child.crv', 'main.crv', 'missing.crv']],
    [['render', '--include-root', '.', '--report-losses', 'child.crv', 'main.crv']],
  ])('is refused before the product: %j', (args) => { expectRefused(including(), [args]) })

  it('stops the run at the input with the include, behind the products of earlier ones', () => {
    const dir = including()
    const before = snapshot(dir)
    const late = cli(dir, ['render', '--report-losses', 'sub/../sub/leaf.crv', 'b.crv', 'deep.crv', 'c.crv'])
    expect([late.status, late.stdout, late.stderr.slice(0, 14)]).toEqual([2, '<p>b</p>\n', 'carve[usage]: '])
    const first = cli(dir, ['render', '--report-losses', 'sub/leaf.crv', 'deep.crv', 'b.crv'])
    expect([first.status, first.stdout]).toEqual([2, ''])
    expect(snapshot(dir)).toEqual(before)
  })

  it.runIf(posix)('is refused behind symbolic and hard links on either side', () => {
    const dir = including()
    symlinkSync('child.crv', join(dir, 'link.crv'))
    symlinkSync('link.crv', join(dir, 'link2'))
    linkSync(join(dir, 'child.crv'), join(dir, 'hard'))
    writeFileSync(join(dir, 'vialink.crv'), '{{ link.crv }}\n')
    expectRefused(dir, [
      ['render', '--report-losses', 'link2', 'main.crv'],
      ['render', '--report-includes', 'hard', 'main.crv'],
      ['render', '--report-includes', 'child.crv', 'vialink.crv'],
      ['render', '--report-losses', 'link.crv', 'vialink.crv'],
    ])
  })

  it('lists the files that the includes of the render read, by the same heading ids', () => {
    const dir = including()
    writeFileSync(join(dir, 'part.crv'), '{{ intro.crv #Intro }}\n')
    writeFileSync(join(dir, 'intro.crv'), '= Intro\n\n{{ child.crv }}\n')
    for (const [ids, reads] of [['keep-case', true], ['lower', false]] as const) {
      const { status } = cli(dir, ['render', '--heading-ids', ids, '--report-includes', 'r.json', 'part.crv'])
      expect([status, readFileSync(join(dir, 'r.json'), 'utf8').includes('child.crv')]).toEqual([0, reads])
    }
    expectRefused(dir, [['render', '--report-includes', 'child.crv', 'part.crv']])
  })

  it('leaves a file alone that no include read', () => {
    const dir = including()
    for (const args of [['render', '--report-losses', 'c.crv', 'main.crv'], ['render', '--report-includes', 'sub/leaf.crv', 'main.crv'],
      ['render', '--no-includes', '--report-losses', 'child.crv', 'main.crv'],
      ['render', '--report-losses', 'new.json', '--report-includes', '-', 'main.crv', 'deep.crv']]) {
      expect([args, cli(dir, args).status]).toEqual([args, 0])
    }
    expect(JSON.parse(readFileSync(join(dir, 'c.crv'), 'utf8'))).toMatchObject({ files: [{ file: 'main.crv' }] })
  })
})
