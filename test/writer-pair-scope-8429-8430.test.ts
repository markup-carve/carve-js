// C2-W-069: a mark in a bracket or a run that cannot pair asks for no braced emphasis.
import { describe, expect, it } from 'vitest'
import { format } from '../src/index.ts'

const KEPT = [
  '/^[/]/', '*[*](u)*', '/[/]{.a}/', '*^[*]*', '/[/][]/\n\n[/]: u',
  '/a//--/', '/{/--/', '/a//.../', '*a**--*', '*{*--*',
]

describe('a mark that cannot pair with the emphasis around it', () => {
  it.each(KEPT)('keeps the bare form of %j', (source) => {
    expect(format(source)).toBe(`${source}\n`)
  })
})
