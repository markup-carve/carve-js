// The options of a render that decide what it writes, for a document transform that measures its own output.
import { type Settings } from './options.ts'

export type RenderOutput = Pick<Settings, 'urlPolicy' | 'roundtrip' | 'rawHtml' | 'symbols' | 'profile'>

const DEFAULTS: RenderOutput = { urlPolicy: {}, roundtrip: false, rawHtml: false, symbols: {}, profile: 'full' }

let current = DEFAULTS

export function renderOutput(): RenderOutput {
  return current
}

/** Runs `run` with `renderOutput()` giving `output`. */
export function withRenderOutput<T>(output: RenderOutput, run: () => T): T {
  const outer = current
  current = output
  try {
    return run()
  } finally {
    current = outer
  }
}
