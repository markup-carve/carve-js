import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
const args = [vitest, 'run', 'test/mock-isolation-origin.test.ts', 'test/mock-isolation-contract.test.ts',
  '--pool=forks', '--minWorkers=4', '--maxWorkers=4', '--no-file-parallelism', '--sequence.shuffle', '--sequence.seed=3']
const result = spawnSync(process.execPath, args, { stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)
