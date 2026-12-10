// carve-js#6402: the public option and result types settled before 0.2.1.
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  assessTablePreservation, type CodeBlockRenderer, type CodeBlockNode, type Diagnostic, type DiagnosticCode, fix, fixableRules,
  fixEdits, type IncludeConfig, type IncludeResolver, lint, type LintOptions, type LintPlatform, type MergeConflictReason,
  type ParseOptions, type PatchDirection, parse, prepareLint, type ReadonlyNode, type RenderLossCode, type RenderOptions,
  type RuleId, type SourceEdit, type TableUncheckedField,
} from '../public/index.ts'
import { type RegisteredExtension, upgrade, type UpgradeEdit } from '../public/upgrade.ts'

describe('carve-js#6402: public types', () => {
  it('types each option by its domain', () => {
    expectTypeOf<ParseOptions['includes']>().toEqualTypeOf<IncludeResolver | IncludeConfig | null | undefined>()
    expectTypeOf<RenderOptions['includes']>().toEqualTypeOf<IncludeResolver | IncludeConfig | null | undefined>()
    expectTypeOf<LintOptions['includes']>().toEqualTypeOf<IncludeResolver | IncludeConfig | null | undefined>()
    expectTypeOf<RenderOptions['allowLosses']>().toEqualTypeOf<readonly RenderLossCode[] | undefined>()
    expectTypeOf<LintOptions['platforms']>().toEqualTypeOf<readonly LintPlatform[] | undefined>()
    expectTypeOf<RenderOptions['codeBlockRenderer']>().toEqualTypeOf<CodeBlockRenderer | null | undefined>()
    expectTypeOf<Parameters<CodeBlockRenderer>[0]>().toEqualTypeOf<ReadonlyNode<CodeBlockNode>>()
    expectTypeOf<RegisteredExtension>().not.toBeNever()
    expectTypeOf<PatchDirection>().toEqualTypeOf<'forward' | 'inverse'>()
    expectTypeOf<MergeConflictReason>().not.toBeNever()
  })

  it('keeps the diagnostic code open to codes a later release adds', () => {
    expectTypeOf<DiagnosticCode>().toMatchTypeOf<Diagnostic['code']>()
    expectTypeOf<'a-code-of-0.2.9'>().toMatchTypeOf<Diagnostic['code']>()
  })

  it('lists the fixable rules by rule id and counts applied fixes in a plain record', () => {
    expectTypeOf(fixableRules).toEqualTypeOf<readonly RuleId[]>()
    const result = fix('**a** and ~~b~~\n')
    expect(Object.getPrototypeOf(result.applied)).toBe(Object.prototype)
    expect(Object.isFrozen(result.applied)).toBe(true)
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      output: '*a* and {~b~}\n', applied: { 'markdown-strong-double-star': 1, 'markdown-strikethrough-double-tilde': 1 },
    })
  })

  it('gives fix edits and upgrade edits the source patch edit shape', () => {
    expectTypeOf(fixEdits).returns.toEqualTypeOf<SourceEdit[] | null>()
    expectTypeOf<UpgradeEdit>().toMatchTypeOf<SourceEdit>()
    const source = 'é **b**\n'
    const finding = lint(source).find((entry) => entry.code === 'markdown-strong-double-star')!
    expect(fixEdits(source, finding)).toEqual([{ startOffset: 3, endOffset: 5, replacement: '*' }, { startOffset: 6, endOffset: 8, replacement: '*' }])
    const upgraded = upgrade('é _it_\n', { edits: true })
    expect(upgraded.edits).toEqual([{ startOffset: 3, endOffset: 7, replacement: '{_it_}', entry: 'U-065' }])
  })

  it('counts upgrade record ranges in UTF-8 bytes, as diagnostic ranges count', () => {
    const range = (source: string): unknown => upgrade(source).records.find((record) => record.entry === 'U-415')?.range
    // carve-js#5510's reproduction: `::: tab` starts at byte 24 behind the emoji, UTF-16 offset 22.
    expect(range('a\n\n[Label]\n:::: tabs\n::: tab\nx\n:::\n::::\n')).toEqual({ startOffset: 21, endOffset: 34 })
    expect(range('😀\n\n[Label]\n:::: tabs\n::: tab\nx\n:::\n::::\n')).toEqual({ startOffset: 24, endOffset: 37 })
    expect(range('é\n\n[Label]\n:::: tabs\n::: tab\nx\n:::\n::::\n')).toEqual({ startOffset: 22, endOffset: 35 })
  })

  it('lints a string or a prepared handle', () => {
    expectTypeOf(lint).parameter(0).toEqualTypeOf<string | ReturnType<typeof prepareLint>>()
    expect(lint(prepareLint('a\n'))).toEqual(lint('a\n'))
    expect(() => lint({ document: parse('a') } as never)).toThrow('not a prepared lint handle')
  })

  it('names what the table assessment leaves unchecked', () => {
    const report = assessTablePreservation(parse('| a |\n'), 'markdown')
    expectTypeOf(report.unchecked).toEqualTypeOf<readonly TableUncheckedField[]>()
    expect(report.unchecked).toEqual(['non-table-semantics', 'assets', 'renderer-extensions', 'host-processing'])
  })
})
