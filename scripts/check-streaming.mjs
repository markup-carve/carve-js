// Run the pinned specification's streaming replay against the built JavaScript adapter.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { planBatches, runBatch, runBenchmark, sources, splitPlans, textPlans } from '../spec/scripts/streaming-conformance.mjs'

const mode = process.argv[2] ?? '--ci'
if (!['--ci', '--exhaustive', '--profile'].includes(mode)) throw Error('usage: node scripts/check-streaming.mjs [--ci|--exhaustive|--profile]')
const shardArg = process.argv.find(arg => arg.startsWith('--shard='))
const shardMatch = /^--shard=(\d+)\/(\d+)$/.exec(shardArg ?? '--shard=1/1')
if (shardMatch === null) throw Error('shard must be --shard=N/M')
const shard = Number(shardMatch[1])
const shardCount = Number(shardMatch[2])
if (shard < 1 || shardCount < 1 || shard > shardCount) throw Error('shard index is out of range')
const adapter = fileURLToPath(new URL('../build/streaming-adapter.mjs', import.meta.url))
// Refresh after a spec pin changes: node scripts/check-streaming.mjs --profile.
// These are elapsed milliseconds per source from a complete local CI-plan run;
// greedy assignment uses measured work rather than equal case counts.
const costsFile = fileURLToPath(new URL('./streaming-costs.json', import.meta.url))

// Every byte boundary is replayed for small cases. Larger cases use the same
// fixed boundaries regardless of syntax, including both ends and adjacent
// boundaries, plus a four-chunk session and the spec's text chunk plans.
// --exhaustive retains the spec's full prefix-by-prefix replay for diagnosis.
function streamingPlans(source) {
  const length = source.bytes.length / 2
  if (mode === '--exhaustive' || length <= 64) return [...splitPlans(length), ...textPlans(source.bytes)]
  const points = new Set([0, 1, 2, Math.floor(length / 4), Math.floor(length / 2),
    Math.floor(length * 3 / 4), length - 2, length - 1, length])
  const pairs = [...points].sort((a, b) => a - b).map(point => [point, length - point])
  const quarters = [0, Math.floor(length / 4), Math.floor(length / 2), Math.floor(length * 3 / 4), length]
  return [...pairs, quarters.slice(1).map((point, index) => point - quarters[index]), ...textPlans(source.bytes)]
}

function shardAssignment(all, costs) {
  const loads = Array(shardCount).fill(0)
  const assigned = Array.from({ length: shardCount }, () => [])
  const weighted = all.map((source, index) => ({ source, index,
    cost: costs[source.id] ?? source.bytes.length * streamingPlans(source).length }))
  weighted.sort((left, right) => right.cost - left.cost || left.index - right.index)
  for (const item of weighted) {
    const target = loads.indexOf(Math.min(...loads))
    assigned[target].push(item.source)
    loads[target] += item.cost
  }
  return { assigned, loads }
}

execFileSync('node_modules/.bin/esbuild', [
  'scripts/streaming-adapter.ts', '--bundle', '--platform=node', '--format=esm',
  '--outfile=build/streaming-adapter.mjs', '--log-level=warning',
])
execFileSync('chmod', ['+x', adapter])
if (shard === 1 && mode !== '--profile') runBenchmark(adapter)
const all = sources()
const costs = mode === '--profile' ? {} : JSON.parse(readFileSync(costsFile, 'utf8'))
const { assigned, loads } = shardAssignment(all, costs)
const selected = mode === '--profile' ? all : assigned[shard - 1]
if (mode !== '--profile') console.log(`streaming: shard ${shard}/${shardCount}, ${selected.length} sources, measured weight ${loads[shard - 1].toFixed(0)} ms`)
let checked = 0
let plansChecked = 0
const started = performance.now()
for (const source of selected) {
  const sourceStarted = performance.now()
  const plans = streamingPlans(source)
  for (const batch of planBatches(plans)) runBatch(source, batch, adapter)
  if (mode === '--profile') costs[source.id] = Math.max(1, Math.round(performance.now() - sourceStarted))
  plansChecked += plans.length
  checked++
  if (checked % 100 === 0) console.log(`streaming: ${checked} sources, ${plansChecked} plans passed, ${((performance.now() - started) / 1000).toFixed(1)} s`)
}
if (mode === '--profile') writeFileSync(costsFile, `${JSON.stringify(costs, null, 2)}\n`)
console.log(`streaming: ${checked} sources, ${plansChecked} plans passed (${mode}, shard ${shard}/${shardCount}, ${((performance.now() - started) / 1000).toFixed(1)} s)`)
