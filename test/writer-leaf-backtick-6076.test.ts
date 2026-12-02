import { describe, expect, it } from 'vitest'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const source = '::a[\\``]`]\n'

function checkReadback(input: string): void {
  const tree = parse(input, { positions: false })
  expect(JSON.stringify(tree.children), input).toContain('"type":"leaf_extension"')
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics, input).toEqual([])
  expect(parse(written.source, { positions: false }).children, input).toEqual(tree.children)
}

describe('leaf-label text backticks beside code spans (#6076)', () => {
  it('preserves the escaped backtick in the reported regression', () => {
    const result = writeWithDiagnostics(parse(source, { positions: false }))
    expect(result).toEqual({ source, diagnostics: [] })
    checkReadback(source)
  })

  it('keeps every trailing text backtick distinct from the code opener', () => {
    checkReadback('::a[\\`\\``]`]\n')
    checkReadback('::a[\\`\\`\\``[ ]`]\n')
    checkReadback('::a[*x\\``]`*]\n')
    checkReadback('::a[[x\\``]`]{}]\n')
    checkReadback('::a[\\`\\``]`{=html}]\n')
  })

  it('reads back 1,000 labels across code runs, brackets, siblings, and hosts', () => {
    const prefixes = ['', 'x', '*strong* ', '\\[', 'q\\]']
    const values = [']', '[', 'x]y', '[x]']
    const suffixes = ['', ' z', ' *bold*', ' \\]']
    const hosts = [
      (line: string) => line,
      (line: string) => `- ${line}`,
      (line: string) => `> ${line}`,
      (line: string) => `::: box\n${line}:::\n`,
      (line: string) => `[^n]: ${line}`,
    ]
    for (let index = 0; index < 1000; index++) {
      const prefix = prefixes[index % prefixes.length]!
      const value = values[Math.floor(index / 5) % values.length]!
      const suffix = suffixes[Math.floor(index / 20) % suffixes.length]!
      const host = hosts[Math.floor(index / 80) % hosts.length]!
      const textTicks = '\\`'.repeat(1 + Math.floor(index / 400) % 3)
      const ticks = '`'.repeat(1 + Math.floor(index / 80) % 3)
      checkReadback(host(`::a[${prefix}${textTicks}${ticks}${value}${ticks}${suffix}]\n`))
    }
  })
})
