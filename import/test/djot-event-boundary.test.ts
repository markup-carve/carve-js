import { expect, it, vi } from 'vitest'
import { ImportInputError, runImport } from '../src/kit.ts'
import { parseDjot, readDjot } from '../src/djot-tree.ts'

vi.mock('@djot/djot', async importOriginal => ({ ...await importOriginal<typeof import('@djot/djot')>(),
  parseEvents: (input: string) => {
  if (input === 'stack') throw new RangeError('Maximum call stack size exceeded')
  if (input === 'ignored') return [{ startpos: 0, endpos: 0, annot: '-linktext' }]
  if (input === 'new-event') return [{ startpos: 0, endpos: 0, annot: 'upstream_new_event' }]
  if (input === 'invalid-child') return [{ startpos: 0, endpos: 0, annot: 'str' }]
  throw new Error('upstream event failure')
  } }))

it('preserves the upstream cause at the Djot import boundary', () => {
  try {
    readDjot('x')
  } catch (error) {
    if (!(error instanceof ImportInputError)) throw error
    expect(error).toMatchObject({ message: 'upstream event failure', from: 'djot', reason: 'invalid-input' })
    expect(error.cause).toBeInstanceOf(Error)
    return
  }
  throw new Error('expected a Djot import refusal')
})

it('keeps the direct Djot parser error distinct', () => {
  expect(() => parseDjot('x')).toThrow('upstream event failure')
})

it('keeps stack overflow available for the existing depth-limit normalization', () => {
  expect(() => readDjot('stack')).toThrow(RangeError)
  expect(() => runImport('djot', {}, () => { throw new RangeError('Maximum call stack size exceeded') }))
    .toThrow('Foreign input exceeds the engine tree depth limit')
})

it('ignores a known Djot close event and refuses an unknown one', () => {
  expect(readDjot('ignored').children).toEqual([])
  expect(() => readDjot('new-event')).toThrow('Unknown Djot event: upstream_new_event')
})

it('refuses an upstream inline child at the document root', () => {
  expect(() => readDjot('invalid-child')).toThrow('Djot event children do not match their container')
})
