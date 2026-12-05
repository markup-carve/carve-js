import { describe, expect, it } from 'vitest'
import { format } from '../src/index.ts'

describe('carve-js#5715: Stage B keeps the verified escapes when a verbatim reference is restored', () => {
  // C2-W-003, C2-W-075, C2-W-091: the writer does not prune verified escapes after reference restoration.
  const cases: [string, string][] = [
    ['[{\\%[^]^[[^[]%}][\\^]', '\\[\\{%\\[^]^\\[[\\^\\[\\]%}][\\^]\n'],
    ['\\[\\{%[^]^\\[[\\^\\[\\]%}][\\^]', '\\[\\{%\\[^]^\\[[\\^\\[\\]%}][\\^]\n'],
    [`${'> '.repeat(201)}[*][>]/*{\n}\\*/`, `${'> '.repeat(201)}[\\*][>]/\\*{\n${'> '.repeat(200)}}\\*/\n`],
  ]
  for (const [input, written] of cases) {
    it(`writes ${JSON.stringify(input.slice(-30))} once and keeps it`, () => {
      const once = format(input)
      expect(once).toBe(written)
      expect(format(once)).toBe(once)
      expect(format(once, { normalize: true })).toBe(once)
    })
  }
})
