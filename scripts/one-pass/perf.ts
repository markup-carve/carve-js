// Bundle once so Node can run the same code on both sides with JIT and the TS loader disabled.
// node_modules/.bin/esbuild scripts/one-pass/perf.ts --bundle --platform=node --format=esm --outfile=_perf.mjs
// node _perf.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, openSync, readSync, writeSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, parseWithLayout, treesEqual } from '../../src/index.ts'
import { writeTree } from '../../src/write.ts'
import { onePass } from './writer.ts'

const line = '[a *[a][]*[x]: /u\n'
const modes = ['rounds', 'direct'] as const
type Mode = typeof modes[number]

function worker(mode: Mode, size: number, dir: string): void {
  const input = line.repeat(Math.floor(size * 1024 / line.length))
  const { tree, layout } = parseWithLayout(input)
  const write = mode === 'rounds' ? () => writeTree(tree, { layout }, true, input).source : () => onePass(tree, { layout })
  const warm = write()
  const control = openSync(dir + '/control', 'w')
  const ack = openSync(dir + '/ack', 'r')
  const buffer = Buffer.alloc(32)
  const signal = (command: string): void => {
    writeSync(control, command + '\n')
    if (readSync(ack, buffer) < 4 || buffer.toString('utf8', 0, 4) !== 'ack\n') throw new Error('No perf acknowledgement')
  }
  global.gc?.()
  signal('enable')
  const output = write()
  signal('disable')
  if (output !== warm) throw new Error('Unstable output')
  console.log(input.length, output.length, treesEqual(tree, parse(output)))
}

function measure(mode: Mode, size: number, dir: string): void {
  const result = spawnSync('perf', ['stat', '-e', 'instructions:u', '-x,', '-D', '-1',
    '--control=fifo:' + dir + '/control,' + dir + '/ack', '--', process.execPath, '--jitless', '--predictable',
    '--expose-gc', '--min-semi-space-size=256', '--max-semi-space-size=256',
    fileURLToPath(import.meta.url), mode, String(size), dir], { encoding: 'utf8' })
  const count = /^(\d+),,instructions:u/m.exec(result.stderr)?.[1]
  if (result.status !== 0 || !count) throw new Error(result.stderr, { cause: result.error })
  console.log(size, mode, result.stdout.trim(), count)
}

function benchmark(): void {
  const dir = mkdtempSync(resolve(import.meta.dirname, '_counter-'))
  execFileSync('mkfifo', [dir + '/control', dir + '/ack'])
  console.log('KiB mode input output sameTree instructions')
  for (const size of [2, 8, 12, 16, 32]) {
    for (let round = 0; round < 3; round++) {
      for (const mode of round % 2 === 0 ? modes : [...modes].reverse()) measure(mode, size, dir)
    }
  }
}

const [mode, size, dir] = process.argv.slice(2)
if ((mode === 'rounds' || mode === 'direct') && size && dir) worker(mode, Number(size), dir)
else benchmark()
