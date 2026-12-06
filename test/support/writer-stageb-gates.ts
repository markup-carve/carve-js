// Generated-input gates for the bounded Stage B procedure. C2-W-088 permits a
// reported C2-W-117 loss for a supplied tree without an authored sidecar.
import { formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics, type DocumentNode } from '../../src/index.ts'
import { type Diagnostic } from '../../src/diagnostics.ts'
import { isRefusal, type RandomRunResult, type WriterEnumerationResult } from './writer-checks.ts'

interface StageBGate { failure: string | null, loss: string | null, refused: boolean }
const MAX_REPORTED = 20
const show = (value: string): string => JSON.stringify(value)
const lossOf = (diagnostics: readonly Diagnostic[]): string | null => {
  const losses = diagnostics.filter((entry) => entry.channel === 'render-loss')
  return losses.length === 0 ? null : losses.map((entry) => `${entry.code} at ${show(entry.path ?? '')}`).join(', ')
}

/** C2-W-002 and C2-W-003, with the diagnostic result of both writer paths. */
export function checkStageBGates(source: string): StageBGate {
  const tree = parse(source)
  const formatted = formatWithDiagnostics(source)
  const formattedLoss = lossOf(formatted.diagnostics)
  if (isRefusal(tree, formatted.diagnostics)) return { failure: null, loss: null, refused: true }
  if (formattedLoss !== null) return { failure: `with the record: ${formattedLoss}`, loss: null, refused: false }
  if (!treesEqual(parse(formatted.source), tree)) {
    return { failure: `C2-W-002, ${show(formatted.source)} parses to another tree`, loss: null, refused: false }
  }
  const again = formatWithDiagnostics(formatted.source)
  const againLoss = lossOf(again.diagnostics)
  if (againLoss !== null) return { failure: `format again: ${againLoss}`, loss: null, refused: false }
  if (again.source !== formatted.source) {
    return { failure: `C2-W-003, ${show(formatted.source)} becomes ${show(again.source)}`, loss: null, refused: false }
  }
  return checkStageBPlain(tree)
}

function checkStageBPlain(tree: DocumentNode): StageBGate {
  const plain = writeWithDiagnostics(tree)
  if (isRefusal(tree, plain.diagnostics)) return { failure: null, loss: null, refused: true }
  const plainLoss = lossOf(plain.diagnostics)
  if (plainLoss !== null) return { failure: null, loss: `without the record: ${plainLoss}`, refused: false }
  const parsed = parse(plain.source)
  if (!treesEqual(parsed, tree)) {
    return { failure: `C2-W-002 without the record, ${show(plain.source)} parses to another tree`, loss: null, refused: false }
  }
  const rewritten = writeWithDiagnostics(parsed)
  const rewriteLoss = lossOf(rewritten.diagnostics)
  if (rewriteLoss !== null) return { failure: null, loss: `write again: ${rewriteLoss}`, refused: false }
  return rewritten.source === plain.source ? { failure: null, loss: null, refused: false } :
    { failure: `C2-W-003 without the record, ${show(plain.source)} becomes ${show(rewritten.source)}`, loss: null, refused: false }
}

/** Count a generated case without calling the throwing convenience API on a reported loss. */
function countCase(source: string, result: WriterEnumerationResult, maxReported: number): void {
  result.documents++
  let gates: StageBGate
  try { gates = checkStageBGates(source) }
  catch (error) { gates = { failure: `threw ${String(error)}`, loss: null, refused: false } }
  if (gates.refused) result.refused++
  if (gates.loss !== null) {
    result.failureCount++
    result.lossCount++
    if (result.losses.length < maxReported) result.losses.push(`${show(source)}: ${gates.loss}`)
  }
  if (gates.failure === null) return
  result.failureCount++
  if (result.failures.length < maxReported) result.failures.push(`${show(source)}: ${gates.failure}`)
}

const emptyResult = (): WriterEnumerationResult => ({
  documents: 0, refused: 0, failures: [], failureCount: 0, lossCount: 0, losses: [], undecided: 0, undecidedSamples: [],
})

export function enumerateStageB(
  alphabet: readonly string[], length: number, glue: string, prefix: string, maxReported = MAX_REPORTED,
): WriterEnumerationResult {
  const result = emptyResult()
  const choice = new Array<number>(length).fill(0)
  const parts = new Array<string>(length).fill('')
  for (;;) {
    for (let at = 0; at < length; at++) parts[at] = alphabet[choice[at]!]!
    countCase(prefix + parts.join(glue), result, maxReported)
    let at = length - 1
    while (at >= 0 && choice[at] === alphabet.length - 1) choice[at--] = 0
    if (at < 0) return result
    choice[at]!++
  }
}

export function randomStageB(
  count: number, random: () => number, build: (random: () => number) => string, maxReported = MAX_REPORTED,
): RandomRunResult {
  const counted = emptyResult()
  for (let at = 0; at < count; at++) countCase(build(random), counted, maxReported)
  return {
    documents: counted.documents, refused: counted.refused, failures: counted.failures,
    failureCount: counted.failureCount, losses: counted.losses, lossCount: counted.lossCount,
    silentCount: counted.failureCount - counted.lossCount,
  }
}
