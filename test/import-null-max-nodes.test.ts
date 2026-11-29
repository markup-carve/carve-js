import { describe, expect, it } from 'vitest'
import { CarveOptionError, importDocument as importCore } from '../public/index.ts'
import { importDocument as importFormats } from '../public/formats.ts'

describe('HTML import nullable node budget', () => {
  for (const [name, run] of [['core', importCore], ['formats', importFormats]] as const) {
    it(`${name} accepts the null default and validates supplied counts`, () => {
      const input = '<p>x</p>'
      expect(run(input, { from: 'html', maxNodes: null }).source).toBe(run(input, { from: 'html' }).source)
      expect(() => run(input, { from: 'html', maxNodes: -1 })).toThrow(CarveOptionError)
      expect(() => run(input, { from: 'html', maxNodes: '2' as unknown as number })).toThrow(CarveOptionError)
    })
  }
})
