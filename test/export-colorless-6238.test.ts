// Ports the colorless ANSI assertions in carve-php 0.1.18 NonHtmlCrossRefTest and NonHtmlRendererSecurityTest.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toAnsi, toPlainText } from '../src/export/index.ts'
import { CarveOptionError } from '../src/options.ts'

describe('colorless ANSI export', () => {
  it('keeps terminal layout and removes every SGR sequence', () => {
    const tree = parse('= Title\n\nSee </#Title>.\n')
    const colored = toAnsi(tree).output
    const colorless = toAnsi(tree, { useColors: false }).output
    expect(colorless).toBe('Title\n═════\n\nSee Title.\n')
    expect(colorless).toBe(colored.replace(/\x1b\[[0-9;]*m/gu, ''))
    expect(toPlainText(tree).output).toBe('Title\n\nSee Title.\n')
  })

  it('refuses a color option on the plain target', () => {
    expect(() => toPlainText(parse('a'), { useColors: false } as never)).toThrow(CarveOptionError)
  })
})
