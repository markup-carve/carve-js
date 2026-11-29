// carve#6852: the C2-I-118 counter scan and pairing events agree with the reader tree.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { counterPairs, counterReadsBack, treePairs } from '../src/write-counter-model.ts'
import { createWriter } from '../src/write-state.ts'

const unit = '[a *[a][]*[x]: /u'

const forms = [
  unit,
  `p ${unit}`,
  `[[${unit}`,
  `${unit} {*x*}`,
  `${unit} \\*`,
  `\\[${unit}`,
  `x [${unit}`,
  `q {*x*} ${unit}`,
]

describe('C2-I-118: counter scan and tree pairing on the CC-2323 family', () => {
  it('decides an unchanged readback without a tree', () => {
    const source = `${unit}\n`.repeat(3)
    const paragraph = parse(source).children[0]!
    const lines = source.trimEnd().split('\n')
    const writer = createWriter(null, false)
    expect(counterReadsBack(writer, paragraph, lines)).toBe(true)
  })

  it('leaves embedded line feeds and a later list marker to the tree path', () => {
    const writer = createWriter(null, false)
    const paragraph = { type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'a\nb' }] }
    expect(counterReadsBack(writer, paragraph, ['a', 'b'])).toBeNull()
    expect(counterReadsBack(writer, paragraph, ['a', '1. y'])).toBeNull()
    const previous = process.env.CARVE_COUNTER_CHECK
    process.env.CARVE_COUNTER_CHECK = '1'
    try {
      const document = parse('a\nb\n')
      document.children = [paragraph]
      writeTreeWithStats(document, undefined, 'plan')
    } finally {
      if (previous === undefined) delete process.env.CARVE_COUNTER_CHECK
      else process.env.CARVE_COUNTER_CHECK = previous
    }
  })

  it('agrees at the depth transitions of the original line', () => {
    for (const lines of [1, 98, 100, 105, 106, 107, 108, 112, 116, 120, 122, 154, 168, 682]) {
      const source = `${unit}\n`.repeat(lines)
      const document = parse(source)
      const model = counterPairs(source.trimEnd().split('\n'))
      const tree = treePairs(document.children[0]!)
      expect(model, `model ${lines}`).not.toBeNull()
      expect(model, `pairs ${lines}`).toEqual(tree)
    }
  })

  it('agrees on 1,000 changes of text, brackets, braced strong and escapes', () => {
    const previous = process.env.CARVE_COUNTER_CHECK
    process.env.CARVE_COUNTER_CHECK = '1'
    try {
      for (let variant = 0; variant < 1000; variant++) {
        const lines = 1 + (variant % 125)
        const line = forms[Math.floor(variant / 125)]!
        const source = `${line}\n`.repeat(lines)
        const document = parse(source)
        expect(document.children.length, `blocks ${variant}`).toBe(1)
        const model = counterPairs(source.trimEnd().split('\n'))
        const tree = treePairs(document.children[0]!)
        expect(model, `model ${variant}`).not.toBeNull()
        expect(model, `pairs ${variant}`).toEqual(tree)
        // The test mode also checks each candidate round inside the current writer.
        writeTreeWithStats(document, undefined, 'plan')
      }
    } finally {
      if (previous === undefined) delete process.env.CARVE_COUNTER_CHECK
      else process.env.CARVE_COUNTER_CHECK = previous
    }
  }, 120_000)
})
