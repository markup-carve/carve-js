import { describe, expect, it } from 'vitest'
import { html01, html02 } from '../src/engines.ts'
import { compareHtmlExact } from '../src/compare.ts'
import { upgrade } from '../src/upgrade.ts'

const NBSP = '\u00a0'
const CODE = '`x\n  b. y`'

describe('carve-js#6965: the explicit spelling keeps what it does not write itself', () => {
  it.each([
    ['a list mark', `a. b *${NBSP}*\n`, `a\\. b {*${NBSP}*}\n`],
    ['a list mark in a link', `- *${NBSP}* [x\n  a. y](url)\n`, `- {*${NBSP}*} [x\n  a\\. y](url)\n`],
    ['a list mark in an image', `- *${NBSP}* ![x\n  a. y](url)\n`, `- {*${NBSP}*} ![x\n  a\\. y](url)\n`],
    ['a list mark beside a code span', `a. b *${NBSP}* ${CODE}\n`, `a\\. b {*${NBSP}*} ${CODE}\n`],
    ['dashes that another rule replaces', `a. *${NBSP}* x {--} y\n`, `a\\. {*${NBSP}*} x -- y\n`],
    ['a footnote mark', `z[^n] *${NBSP}*\n\n[^n]: x\n`, `z[^n] {*${NBSP}*}\n\n[^n]: x\n`],
    ['an underline in a link', `*${NBSP}* [_u v_](url)\n`, `{*${NBSP}*} [{_u v_}](url)\n`],
    ['code in a referenced footnote', `z[^n] a. *${NBSP}*\n\n[^n]: *x* ${CODE}\n`, `z[^n] a. {*${NBSP}*}\n\n[^n]: {*x*} ${CODE}\n`],
  ])('%s', (_name, input, output) => {
    const result = upgrade(input)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
  })

  it('writes no backslash into the code of a footnote that nothing references', () => {
    const input = `a. *${NBSP}*\n\n[^n]: *x* ${CODE}\n`
    const result = upgrade(input)
    expect(result.output).toBe(`a\\. {*${NBSP}*}\n\n[^n]: {*x*} ${CODE}\n`)
    const reference = '\nz[^n]\n'
    expect(compareHtmlExact(html01(input + reference), html02(result.output + reference, false)).equal).toBe(true)
  })

  it('writes one backslash between a dash and a hyphen in such a footnote', () => {
    const result = upgrade(`a. *${NBSP}* x {--} y\n\n[^n]: *x* {--}- y\n`)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(`a\\. {*${NBSP}*} x -- y\n\n[^n]: {*x*} --\\- y\n`)
  })

  it('keeps the quotes of such a footnote when two rules write the same quote elsewhere', () => {
    const input = `a. *${NBSP}*\n\na:{%a%}" b\n\n[^n]: and/"or" too\n`
    const result = upgrade(input)
    const reference = '\nz[^n]\n'
    expect(result.check).toBe('pass')
    expect(compareHtmlExact(html01(input + reference), html02(result.output + reference, false)).equal).toBe(true)
  })

  it('reports no conflict where two rules write the same quote', () => {
    const result = upgrade(`a. *${NBSP}* 'abc\n`)
    expect(result.check).toBe('pass')
    expect(JSON.stringify(result.records)).not.toContain('upgrade-conflict')
  })

  it.each([
    ['a code span', `- *bold* ${CODE}\n`, `- *bold* ${CODE}\n`],
    ['a critic comment', '- *bold* [x {#x\n  b. y#}](url)\n', '- *bold* [x {#x\n  b. y#}](url)\n'],
    ['an ordinary comment', '- text {%x\n  a. y\n  more%}\n', '- text {%x\n  a\\. y\n  more%}\n'],
    ['code in an inline footnote', `- *${NBSP}* [x ^[x ${CODE}]]{.x}\n`, `- {*${NBSP}*} [x ^[x ${CODE}]]{.x}\n`],
    ['a link beside a footnote mark', `*b* [_u v_](url)[^n]\n\n*${NBSP}*\n\n[^n]: x\n`,
      `*b* [{_u v_}](url)[^n]\n\n{*${NBSP}*}\n\n[^n]: x\n`],
  ])('earlier attempts still decide %s', (_name, input, output) => {
    const result = upgrade(input)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
  })
})
