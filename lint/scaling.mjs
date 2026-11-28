// Growth ratio of a lint scaling guard, kept steady against runner noise.
//
// Sizes are interleaved and alternate which runs first, each sample is the median of five rounds, and a ratio
// over the bound is sampled again up to four times with the lowest reading kept: a stall only adds time, while a
// quadratic path reads the square of the size multiple on every honest sample.
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

const ROUNDS = 5
const ATTEMPTS = 4
// A small side under 2 ms is mostly timer and scheduler noise.
const FLOOR_MS = 2

const sample = (work, inputs) => {
  const samples = [[], []]
  for (let round = 0; round < ROUNDS; round++) {
    for (const index of round % 2 === 0 ? [0, 1] : [1, 0]) {
      const started = performance.now()
      work(inputs[index])
      samples[index].push(performance.now() - started)
    }
  }
  const [small, large] = samples.map(median)
  return { small, large, ratio: large / Math.max(small, FLOOR_MS) }
}

export const growth = (work, inputs, bound) => {
  for (const input of inputs) work(input)
  let best = sample(work, inputs)
  for (let attempt = 1; attempt < ATTEMPTS && best.ratio >= bound; attempt++) {
    const next = sample(work, inputs)
    if (next.ratio < best.ratio) best = next
  }
  return best
}

export const describeGrowth = ({ small, large, ratio }) =>
  `small ${small.toFixed(1)} ms, large ${large.toFixed(1)} ms, ratio ${ratio.toFixed(1)}`
