// Run the pinned specification's streaming replay against the built JavaScript adapter.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ciPlans, planBatches, runBatch, runBenchmark, sources, splitPlans, textPlans } from '../spec/scripts/streaming-conformance.mjs'

const mode = process.argv[2] ?? '--ci'
if (!['--ci', '--exhaustive'].includes(mode)) throw Error('usage: node scripts/check-streaming.mjs [--ci|--exhaustive]')
const adapter = fileURLToPath(new URL('../build/streaming-adapter.mjs', import.meta.url))
execFileSync('node_modules/.bin/esbuild', [
  'scripts/streaming-adapter.ts', '--bundle', '--platform=node', '--format=esm',
  '--outfile=build/streaming-adapter.mjs', '--log-level=warning',
])
execFileSync('chmod', ['+x', adapter])
runBenchmark(adapter)
let checked = 0
let plansChecked = 0
for (const source of sources()) {
  const plans = [...(mode === '--ci' ? ciPlans(source.bytes.length / 2) : splitPlans(source.bytes.length / 2)),
    ...textPlans(source.bytes)]
  for (const batch of planBatches(plans)) runBatch(source, batch, adapter)
  plansChecked += plans.length
  checked++
  if (checked % 100 === 0) console.log(`streaming: ${checked} sources, ${plansChecked} plans passed`)
}
console.log(`streaming: ${checked} sources, ${plansChecked} plans passed (${mode})`)
