import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

// Where a GFM table ends and what counts as a delimiter row, from bugs other GFM parsers fixed in late 2026.
describe('GFM import: table ends and delimiter rows', () => {
  it('block start ends the table (league/commonmark#1180)', () => {
    expect(fromGfm("| a | b |\n| - | - |\n| 1 | 2 |\n> q | r\n")).toBe("|= a |= b |\n| 1 | 2 |\n\n> q | r\n")
    expect(fromGfm("| a | b |\n| - | - |\n- l | m\n")).toBe("|= a |= b |\n\n- l | m\n")
    expect(fromGfm("| a | b |\n| - | - |\n# h | x\n")).toBe("|= a |= b |\n\n= h | x\n")
    expect(fromGfm("| a | b |\n| - | - |\n1. o | p\n")).toBe("|= a |= b |\n\n. o | p\n")
    expect(fromGfm("| a | b |\n| - | - |\n```\nc\n```\n")).toBe("|= a |= b |\n\n```\nc\n```\n")
    expect(fromGfm("| a | b |\n| - | - |\n***\n")).toBe("|= a |= b |\n\n***\n")
  })

  it('indented delimiter row (league/commonmark#1187)', () => {
    expect(fromGfm("| a | b |\n   | - | - |\n")).toBe("|= a |= b |\n")
    expect(fromGfm("| a | b |\n    | - | - |\n")).toBe("\\| a | b |\n\\| - | - |\n")
    expect(fromGfm("   | a | b |\n| - | - |\n")).toBe("|= a |= b |\n")
    expect(fromGfm("    | a | b |\n| - | - |\n")).toBe("```\n| a | b |\n```\n\n\\| - | - |\n")
  })

  it('not a delimiter row (pulldown-cmark#1191, #1194)', () => {
    expect(fromGfm("| a | b |\n|- -| - |\n")).toBe("\\| a | b |\n\\|- -| - |\n")
    expect(fromGfm("| a |\n| -- - |\n")).toBe("\\| a |\n\\| -\\- - |\n")
    expect(fromGfm("| a | b |\n|: -| - |\n")).toBe("\\| a | b |\n\\|: -| - |\n")
  })
})
