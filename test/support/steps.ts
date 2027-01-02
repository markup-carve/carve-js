// Counts what the inline scan does, block by block, so that a test of its cost does not depend on the machine.
import { Session } from 'node:inspector/promises'

interface Steps {
  /**
   * How many blocks of the sources run while `run` does, with the characters that `indexOf` goes over and the entries that
   * `splice` moves.
   */
  count: (run: () => void) => Promise<number>
  stop: () => Promise<void>
}

/** The characters that each search of a string goes over while `run` runs. */
function searched(run: () => void): number {
  const prototype = String.prototype
  const { indexOf } = prototype
  let characters = 0
  prototype.indexOf = function (this: string, text: string, from = 0): number {
    const at = indexOf.call(this, text, from)
    characters += (at < 0 ? this.length : at) - from
    return at
  }
  try {
    run()
  } finally {
    prototype.indexOf = indexOf
  }
  return characters
}

/** The entries behind each `splice` of an array that move while `run` runs. */
function shifted(run: () => void): number {
  const prototype = Array.prototype
  const { splice } = prototype
  let entries = 0
  prototype.splice = function (this: unknown[], start: number, ...rest: unknown[]): unknown[] {
    entries += this.length - start
    return Reflect.apply(splice, this, [start, ...rest]) as unknown[]
  }
  try {
    run()
  } finally {
    prototype.splice = splice
  }
  return entries
}

/** Starts the count. Only the sources that are loaded behind it are counted exactly. */
export async function startSteps(): Promise<Steps> {
  const session = new Session()
  session.connect()
  await session.post('Profiler.enable')
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
  return {
    async count(run) {
      await session.post('Profiler.takePreciseCoverage')
      let moved = 0
      let steps = searched(() => { moved = shifted(run) })
      steps += moved
      const { result } = await session.post('Profiler.takePreciseCoverage')
      for (const { url, functions } of result) {
        if (!url.includes('/src/')) continue
        for (const { ranges } of functions) for (const range of ranges) steps += range.count
      }
      return steps
    },
    async stop() {
      await session.post('Profiler.stopPreciseCoverage')
      session.disconnect()
    },
  }
}
