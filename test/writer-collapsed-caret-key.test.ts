// C2-W-125 case eight, C2-I-089: the label of a collapsed reference is its key, so its caret stays bare behind a text `^[`.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { format, formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'

const tree = (source: string): DocumentNode => JSON.parse(JSON.stringify(parse(source))) as DocumentNode

describe('a collapsed reference with a caret behind a text note opener', () => {
  const sources = [
    String.raw`^[\][^][]\---->`, String.raw`^[\][^][] a\---->`, String.raw`a ^[\][^][]\---->`, String.raw`^[\][^][]*x* \---->`,
    String.raw`^[\][^][] \--->`, String.raw`^[\][^][]x`,
  ]
  for (const line of sources) {
    it(`keeps its key in ${line}`, () => {
      const source = `${line}\n`
      expect(writeWithDiagnostics(tree(source))).toMatchObject({ source, diagnostics: [] })
      expect(format(source)).toBe(source)
    })
  }
})

describe('the brackets beside a caret and a link (carve#8605)', () => {
  for (const [line, expected] of [
    [String.raw`[z] ^[[\[]()`, String.raw`\[z] ^\[[\[]()`],
    [String.raw`^[[\[]() [r]`, String.raw`^\[[\[]() \[r]`],
    [String.raw`a [ b ^[[\[x](/u)`, String.raw`a \[ b ^\[[\[x](/u)`],
  ] as const) {
    it(`takes a backslash before each bracket of text in ${line}`, () => {
      expect(formatWithDiagnostics(`${line}\n`)).toMatchObject({ source: `${expected}\n`, diagnostics: [] })
      expect(writeWithDiagnostics(tree(`${line}\n`))).toMatchObject({ source: `${expected}\n`, diagnostics: [] })
    })
  }
})
