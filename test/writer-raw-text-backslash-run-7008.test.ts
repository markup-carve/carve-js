// carve-js#7008: a raw block written as text searches a run of backslashes once, not again from each backslash.
import { describe, expect, it } from 'vitest'
import { writeWithDiagnostics } from '../src/index.ts'
import { rawTextLines } from '../src/write-raw-text.ts'
import { expectScansLinearly, perfIt } from './helpers/scaling.ts'

const write = (value: string): string =>
  writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [{ type: 'raw_block', format: '=1', value }] }).source

describe('a run of backslashes in a raw block written as text', () => {
  it.each([
    ['\\\\\\x', '\\\\\\x'],
    ['\\`', '\\`'],
    ['\\\\`', '\\\\\\`'],
    ['\\\\\\`', '\\\\\\`'],
    ['\\{%', '\\{%'],
    ['\\\\{%', '\\\\\\{%'],
    ['\\ %%', '\\ \\%%'],
    ['\\:::', '\\:::'],
  ])('escapes an opener behind it only when it is even: %j', (line, escaped) => {
    expect(rawTextLines(line)).toEqual([escaped])
  })

  it('is written unchanged', () => {
    expect(write('\\\\\\x\n')).toBe('\\```==1\n\\\\\\x\n\\```\n')
  })

  // The search takes minutes when its time grows with the square of the run.
  it('is searched once', () => {
    const run = '\\'.repeat(200_000)
    expect(rawTextLines(`${run}x\n${run}\``).join('\n') === `${run}x\n${run}\\\``).toBe(true)
  })

  perfIt('is written in linear time', () => {
    expectScansLinearly((value) => { write(value) }, '\\', { suffix: 'x\n', smallRepeats: 8000, minSampleMs: 50 })
  }, 120_000)
})
