import { describe, expect, it } from 'vitest'
import { canWriteUpgrade, upgrade } from '../src/upgrade.ts'

const NBSP = '\u00a0'

describe('U-273: the explicit spelling replaces the edits at the edges of its paragraph', () => {
  it.each([
    ['a paragraph after it', `*${NBSP}*\n\n_u v_\n`, `{*${NBSP}*}\n\n{_u v_}\n`],
    ['a paragraph before it', `_u v_\n\n*${NBSP}*\n`, `{_u v_}\n\n{*${NBSP}*}\n`],
    ['the start of the same paragraph', `_u v_ *${NBSP}*\n`, `{_u v_} {*${NBSP}*}\n`],
    ['the end of the same paragraph', `*${NBSP}* _u v_\n`, `{*${NBSP}*} {_u v_}\n`],
    ['a quote', `> _u v_\n>\n> *${NBSP}*\n`, `> {_u v_}\n>\n> {*${NBSP}*}\n`],
    ['a list item', `- _u v_\n- *${NBSP}*\n`, `- {_u v_}\n- {*${NBSP}*}\n`],
    ['lines with hard breaks', `Text.\\\n*${NBSP}*\\\n*Bold*\\\nmore\n\n_under line_\n`,
      `Text.\\\n{*${NBSP}*}\\\n{*Bold*}\\\nmore\n\n{_under line_}\n`],
  ])('an underline in %s', (_name, input, output) => {
    const result = upgrade(input)
    expect(result.check).toBe('pass')
    expect(canWriteUpgrade(result)).toBe(true)
    expect(result.output).toBe(output)
  })

  it('writes one backslash before an equals sign that starts the paragraph', () => {
    const result = upgrade(`= a *${NBSP}*\n`)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(`\\= a {*${NBSP}*}\n`)
  })
})
