// Run the pinned specification's streaming replay against the built JavaScript adapter.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ciPlans, planBatches, runBatch, runBenchmark, sources, splitPlans, textPlans } from '../spec/scripts/streaming-conformance.mjs'

const mode = process.argv[2] ?? '--ci'
if (!['--ci', '--exhaustive'].includes(mode)) throw Error('usage: node scripts/check-streaming.mjs [--ci|--exhaustive]')
const shardArg = process.argv.find(arg => arg.startsWith('--shard='))
const shardMatch = /^--shard=(\d+)\/(\d+)$/.exec(shardArg ?? '--shard=1/1')
if (shardMatch === null) throw Error('shard must be --shard=N/M')
const shard = Number(shardMatch[1])
const shardCount = Number(shardMatch[2])
if (shard < 1 || shardCount < 1 || shard > shardCount) throw Error('shard index is out of range')
const adapter = fileURLToPath(new URL('../build/streaming-adapter.mjs', import.meta.url))
execFileSync('node_modules/.bin/esbuild', [
  'scripts/streaming-adapter.ts', '--bundle', '--platform=node', '--format=esm',
  '--outfile=build/streaming-adapter.mjs', '--log-level=warning',
])
execFileSync('chmod', ['+x', adapter])
if (shard === 1) runBenchmark(adapter)
let checked = 0
let plansChecked = 0
for (const [index, source] of sources().entries()) {
  if (index % shardCount !== shard - 1) continue
  const plans = [...(mode === '--ci' ? ciPlans(source.bytes.length / 2) : splitPlans(source.bytes.length / 2)),
    ...textPlans(source.bytes)]
  for (const batch of planBatches(plans)) runBatch(source, batch, adapter)
  plansChecked += plans.length
  checked++
  if (checked % 100 === 0) console.log(`streaming: ${checked} sources, ${plansChecked} plans passed`)
}
console.log(`streaming: ${checked} sources, ${plansChecked} plans passed (${mode}, shard ${shard}/${shardCount})`)
