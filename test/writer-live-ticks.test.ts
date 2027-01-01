// C2-W-010: the values between nested backtick runs overlap, so the search must not read each of them in full.
import { describe, expect, it, vi } from 'vitest'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { TickedTexts } from '../src/write-live-ticks.ts'

const squeezed = (text: string): string => text.replaceAll(/\s+/gu, '')

describe('what stands between backtick runs', () => {
  it('is found for every run and the next one of its length', () => {
    const ticked = new TickedTexts(squeezed)
    ticked.add('a `b ``c d`` e` f `g')
    for (const value of ['b ``c d`` e', 'cd', ' f ']) expect(ticked.has(value)).toBe(true)
    for (const value of ['a', 'g', 'c d`` e', '']) expect(ticked.has(value)).toBe(false)
  })

  it('tells long values of one length apart', () => {
    const ticked = new TickedTexts(squeezed)
    const long = 'x'.repeat(300)
    ticked.add('`1' + long + '2`')
    expect(ticked.has(`1${long}2`)).toBe(true)
    for (const value of [`1${long}3`, `3${long}2`, `1${long}x2`, `1${long.slice(0, 150)}y${long.slice(151)}2`]) expect(ticked.has(value)).toBe(false)
  })

  it('does not compare a value with others of its length and ends', () => {
    const ticked = new TickedTexts(squeezed)
    const end = 'x'.repeat(100)
    const values = Array.from({ length: 2000 }, (_, at) => `${end}${String(at).padStart(5, '0')}${end}`)
    for (const value of values) ticked.add('`' + value + '`')
    const compare = vi.spyOn(String.prototype, 'startsWith')
    const isFound = values.every((value) => ticked.has(value))
    const { length } = compare.mock.calls
    compare.mockRestore()
    expect(isFound).toBe(true)
    expect(length).toBeLessThan(2100)
  })

  it('counts only values over a mark where one is given', () => {
    const ticked = new TickedTexts((text) => text.replaceAll('|', ''), '|')
    ticked.add('`a` `b|c`')
    expect([ticked.has('a'), ticked.has('bc')]).toEqual([false, true])
  })

  it('takes linear work for nested runs', () => {
    const ticks = Array.from({ length: 240 }, (_, at) => '`'.repeat(at + 1))
    const text = [...ticks, 'a b', ...[...ticks].reverse()].join(' c ')
    let read = 0
    new TickedTexts((part) => {
      read += part.length
      return squeezed(part)
    }).add(text)
    expect(read).toBeLessThanOrEqual(text.length)
  })
})

it('writes a group of more leaves than a call takes arguments', () => {
  const tree = parse(`::: |\n^[![[^ x][^y[x]]](u)\n${'a\n'.repeat(130_000)}:::\n`)
  expect(() => writeWithDiagnostics(tree)).not.toThrow()
}, 60_000)
