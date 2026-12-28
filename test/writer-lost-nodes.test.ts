import { describe, expect, it } from 'vitest'
import type { Node } from '../src/ast.ts'
import { LostNodes } from '../src/write-lost-nodes.ts'

const node = (value: string): Node => ({ type: 'text', value })

describe('LostNodes over the losses of another writer', () => {
  it('has their losses and keeps its own changes to itself', () => {
    const [a, b, c] = [node('a'), node('b'), node('c')]
    const below = new LostNodes()
    below.add(a, 'value')
    below.add(b, null)
    const probe = new LostNodes(below)
    expect([probe.size, probe.holds(a, 'value'), probe.fieldsOf(a), [...probe]]).toEqual([2, true, ['value'], [a, b]])
    probe.add(a, 'attrs')
    probe.drop(b, null)
    probe.add(c, null)
    expect([probe.size, probe.has(b), probe.fieldsOf(a), [...probe]]).toEqual([2, false, ['value', 'attrs'], [a, c]])
    expect([below.size, below.has(b), below.fieldsOf(a), [...below]]).toEqual([2, true, ['value'], [a, b]])
    const inner = new LostNodes(probe)
    inner.drop(c, null)
    inner.drop(c, null)
    inner.add(b, 'value')
    expect([inner.size, [...inner]]).toEqual([2, [a, b]])
    expect([probe.size, probe.has(c)]).toEqual([2, true])
  })
})
