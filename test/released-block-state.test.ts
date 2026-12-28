import { describe, expect, it } from 'vitest'
import { acquireState, releaseState, scanBlocks } from '../src/index.ts'

/** The lengths of every list and string a state holds. The typed arrays are its reused buffers. */
function held(value: object): number[] {
  return Object.values(value).flatMap((entry: unknown): number[] => {
    if (typeof entry === 'string' || Array.isArray(entry)) return [entry.length]
    return typeof entry === 'object' && entry !== null && !ArrayBuffer.isView(entry) ? held(entry) : []
  })
}

describe('a released block state', () => {
  it.each([
    ['attribute lines', '{.a}\n%% note\n{k=v}\n'],
    ['attribute lines a table takes', '{header-rows=1}\n{footer-rows=1}\n|= a |= b |\n| 1 | 2 |\n'],
    ['attribute lines a fence takes', '> {table}\n> {.a}\n> ```csv\n> a,b\n> ```\n'],
    ['plus forms', '- a\n+\nb\n\n> c\n+ d\n'],
    ['a label ended by a comment', '[^a]: b\n%% c\n\n:: t\n%% c\n'],
  ])('holds nothing of the document: %s', (_name, src) => {
    const state = acquireState()
    scanBlocks(state, src)
    releaseState(state)
    expect(held(state).filter(length => length > 0)).toEqual([])
  })
})
