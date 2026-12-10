// carve-js#6462, C2-W-088: a pair behind a pair whose bare form closes early keeps its bare form where the bare parse holds it.
import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual } from '../src/index.ts'

describe('carve-js#6462: a pair behind a closed-early pair', () => {
  const cases: [string, string][] = [
    ['emphasis behind a strong', '{*a*/*} /b/\n'],
    ['emphasis glued behind a strong', '{*a*/*}/b/\n'],
    ['strong behind a strong', '{*a*~*} *b*.\n'],
    ['strong behind an emphasis', '{/a/*/} *b* c\n'],
    ['in a quote, with a mark in the content', '> {*a*/*} /b*/+\n'],
    ['in a quote in an item', '- > {/a/*/} *b* c\n'],
    ['behind an escaped brace', '- > \\{{*a*/*} /b/+\n'],
  ]
  for (const [name, source] of cases) {
    it(name, () => {
      const written = format(source)
      expect(written).toBe(source)
      expect(treesEqual(parse(written), parse(source))).toBe(true)
    })
  }
})
