import { expect, it, vi } from 'vitest'
import { ImportInputError } from '../src/kit.ts'
import { parseDjot, readDjot } from '../src/djot-tree.ts'

vi.mock('@djot/djot', () => ({ parseEvents: () => { throw new Error('upstream event failure') } }))

it('preserves the upstream cause at the Djot import boundary', () => {
  try {
    readDjot('x')
  } catch (error) {
    if (!(error instanceof ImportInputError)) throw error
    expect(error).toMatchObject({ message: 'upstream event failure', foreignType: 'djot' })
    expect(error.cause).toBeInstanceOf(Error)
    return
  }
  throw new Error('expected a Djot import refusal')
})

it('keeps the direct Djot parser error distinct', () => {
  expect(() => parseDjot('x')).toThrow('upstream event failure')
})
