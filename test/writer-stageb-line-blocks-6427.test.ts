import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

const LOSSES = new Set(['structure-unspellable', 'field-unspellable'])

describe('C2-W-088: line blocks and nested quotes that 0.2.0 formatted without loss (carve-js#6427)', () => {
  it.each([
    ["> ::: |\n> {=^[=}\\]\n%%\n",
      "> ::: |\n> {=^\\[=}]\n%%\n> :::\n"],
    ["::: |\n``}\\`*`\\{%{*%}\n",
      "::: |\n\\`\\`}\\`*\\`\\{%{*%}\n:::\n"],
    ["::: |\n```}\\`a``a`\n",
      "::: |\n\\`\\`\\`}\\`a\\`\\`a\\`\n:::\n"],
    ["::: |\n/{\\/]/}\\*/*\n\\`|\\`}`\\**`}*\"\"*\n",
      "::: |\n/{\\/]/}\\*/*\n\\`|\\`}`\\**`}*\"\"*\n:::\n"],
    ["::: |\n/{\\/]/}\\*/*\n\\`|\\`}`\\**`}*\"<a:b>*\n",
      "::: |\n/{\\/]/}\\*/*\n\\`|\\`}`\\**`}*\"<a:b>*\n:::\n"],
    ["::: |\n/{\\/]/}\\/[/\n\\`{\\`}`\\**`}*\"{#:#}*\n",
      "::: |\n/{\\/]/}\\/[/\n\\`{\\`}`\\**`}*\"{#:#}*\n:::\n"],
    ["::: |\n*[{*`\\*<a:b>*[\n",
      "::: |\n{*[\\{\\*`*<a:b>*}[\n:::\n"],
    ["> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > {/{-\\/*/{--*{/`\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > >`/}{%\n}%}-}/}\n",
      "> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > {/{-\\/*\\/\\{--*{/`\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > >`/}{%\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > } %}-}/}\n"],
    ["> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > /{-\\``a`{/{#\n\\#}/}``a`{-`{`\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > >`-}/\n",
      "> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > {/{-\\``a`{/{#\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > \\#}/}\\`\\`a`{-`{`\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > >`-}/}\n"],
    ["> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > {/{-\\/*/{--*{/`\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > >`/}-}/}\n",
      "> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > {/{-\\/*\\/\\{--*{/`\n> > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > > >`/}-}/}\n"],
  ])('formats %j without loss', (source, written) => {
    const result = formatWithDiagnostics(source)
    expect(result.diagnostics.filter((entry) => LOSSES.has(entry.code))).toEqual([])
    expect(result.source).toEqual(writtenAs(written))
    expect(treesEqual(parse(result.source), parse(source))).toBe(true)
    expect(formatWithDiagnostics(written).source).toBe(written)
  })
})
