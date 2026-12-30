import { describe, expect, it } from 'vitest'
import { CarveOptionError, fix, fixEdits, type FixOptions, lint, type LintOptions, type SourceEdit } from '../public/index.ts'

function applied(source: string, edits: readonly SourceEdit[] | null): string | null {
  if (edits === null) return null
  let bytes = Buffer.from(source)
  for (const { startOffset, endOffset, replacement } of [...edits].sort((a, b) => b.startOffset - a.startOffset)) {
    bytes = Buffer.concat([bytes.subarray(0, startOffset), Buffer.from(replacement), bytes.subarray(endOffset)])
  }
  return bytes.toString()
}

const heading = (source: string, options: LintOptions) =>
  lint(source, options).find(({ code }) => code === 'snippet-in-heading-id')!

describe('carve-js#7004: fixEdits reads the options of fix', () => {
  const source = '{$ver}: 2\n\n= Release Notes {{ $ver }}\n'

  it('writes the heading id of the given mode', () => {
    const options = { headingIds: 'lower' } as const
    const edits = fixEdits(source, heading(source, options), options)
    expect(edits?.[0]?.replacement).toBe('{#release-notes}\n')
    expect(applied(source, edits)).toBe(fix(source, options).output)
  })

  it('writes the id of the default mode without options', () => {
    expect(fixEdits(source, heading(source, {}))?.[0]?.replacement).toBe('{#Release-Notes}\n')
  })

  it.each(['keep-case', 'lower', 'ascii', 'ascii-lower', 'ascii-strict', 'ascii-strict-lower'] as const)(
    'moves the references of the document under %s, as fix does', (headingIds) => {
      for (const body of ['[x](#über-uns-2) </#über-uns-2>', '[x](#Über-Uns-2)', '[x](#uber-uns-2)', '[x](#Uber-Uns-2)', 'x']) {
        const text = `{$ver}: 2\n\n= Über Uns {{ $ver }}\n\n${body}\n`
        const output = fix(text, { headingIds }).output
        expect(applied(text, fixEdits(text, heading(text, { headingIds }), { headingIds })) ?? text, body).toBe(output)
      }
    })

  it('gives no edits where headings take no id', () => {
    expect(fixEdits(source, heading(source, {}), { headingIds: 'off' })).toBeNull()
  })

  it('refuses a bad extension list for a finding that has no fix', () => {
    const link = '[x](#foo)\n'
    const finding = lint(link).find(({ code }) => code === 'broken-fragment-link')!
    const options = { extensions: [{}] } as unknown as FixOptions
    expect(() => fix(link, options)).toThrow(CarveOptionError)
    expect(() => fixEdits(link, finding, options)).toThrow(CarveOptionError)
    expect(fixEdits(link, finding, {})).toBeNull()
  })

  it('refuses a heading mode that is not a string for a finding that has no fix', () => {
    const link = '[x](#foo)\n'
    const finding = lint(link).find(({ code }) => code === 'broken-fragment-link')!
    for (const headingIds of [['lower'], null, 1, 'nope']) {
      const options = { headingIds } as unknown as FixOptions
      expect(() => fix(link, options), String(headingIds)).toThrow(CarveOptionError)
      expect(() => fixEdits(link, finding, options), String(headingIds)).toThrow(CarveOptionError)
      expect(() => lint(link, options), String(headingIds)).toThrow(CarveOptionError)
    }
    expect(fixEdits(link, finding, { headingIds: 'lower' })).toBeNull()
  })

  it('refuses the options fix refuses', () => {
    const finding = heading(source, {})
    for (const options of [{ includes: null }, { headingIds: 'nope' }, { other: 1 }, null] as unknown[]) {
      expect(() => fix(source, options as FixOptions), JSON.stringify(options)).toThrow(CarveOptionError)
      expect(() => fixEdits(source, finding, options as FixOptions), JSON.stringify(options)).toThrow(CarveOptionError)
    }
  })
})
