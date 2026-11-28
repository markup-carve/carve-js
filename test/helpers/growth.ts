// Growth ratio of a wall-clock scaling guard, kept steady against runner noise (the method of lint/scaling.mjs).
//
// Sizes are interleaved and alternate which runs first, and the ratio compares the fastest run of each size. A
// stall only adds time, so neither minimum can drop below the honest cost: a stall on the small side cannot hide
// growth, and one on the large side cannot fake it once another round runs clean. A ratio over the bound adds
// rounds to the pool, up to four batches, before it stands.
const ROUNDS = 5
const BATCHES = 4
// A small side under 2 ms is mostly timer and scheduler noise.
const FLOOR_MS = 2

export interface Growth { small: number, large: number, ratio: number }

export function growth<T>(work: (input: T) => unknown, inputs: readonly [T, T], bound: number): Growth {
  for (const input of inputs) work(input)
  const fastest = [Infinity, Infinity]
  let ratio = Infinity
  for (let batch = 0; batch < BATCHES && ratio >= bound; batch++) {
    for (let round = 0; round < ROUNDS; round++) {
      for (const index of round % 2 === 0 ? [0, 1] : [1, 0]) {
        const started = performance.now()
        work(inputs[index]!)
        fastest[index] = Math.min(fastest[index]!, performance.now() - started)
      }
    }
    ratio = fastest[1]! / Math.max(fastest[0]!, FLOOR_MS)
  }
  return { small: fastest[0]!, large: fastest[1]!, ratio }
}

export const describeGrowth = ({ small, large, ratio }: Growth): string =>
  `fastest small ${small.toFixed(1)} ms, fastest large ${large.toFixed(1)} ms, ratio ${ratio.toFixed(1)}`
