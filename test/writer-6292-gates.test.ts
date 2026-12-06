import { describe, expect, it } from 'vitest'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { checkGates, checkWriter } from './support/writer-checks.ts'

// Every CarveWriteError input printed by the failed main writer-gates run 47604253614.
const loggedInputs = [
  "x\\*}\\*]\\![^^]",
  "x*}\\![^^](:n[\\!\ufeff\\*",
  "x{#-\\![^^]\\~^[`\r<a:b>",
  "x\\![^-\\,}[^^]\\`",
  "x%}\\![^^]-[",
  "x\\![^^]^\\^[{-",
  "x\\![^^]'\\[-}%} \\^`a`",
  "x\\![^^][^%%\\~{",
  "x*\\![^^]=}!['",
  "x'(/u)[^^]\\![^^]\\-{/^",
  "x{-\\+#}\\![^^]\\=(/u)",
  "x\\![^^]{=\\{.c}",
  "x:n[@\ufeff\\![^^]{{//\\[",
  "x{/^%%\\![^^]{%/\\=",
  "x]\\![^^] {.c}(\\*/}",
  "x<\\![^[\\,@*}]",
  "x\\ \n\\!\\![^^]`{%",
  "x\\!{/}\\-\\![^^]=}",
  "x\\/<a:b>\\![^^]%%{.c}[<a:b>",
  "x\\/\r/\\![^^]\\_!\\_\\",
  "a.  x\\[\\![^\n|= a |\\[\ufeff=}\n  a\n{footer-rows=1}[^^]^[\\+\n+ a |\ufeff-\n- ```#}\\`/}\n-\n[a]: /u\ufeff\\/\n~~~\n- [x] a]\"\\=\n![a](b)|*{#\n|= a |",
  "  2. a\\![^^]\\,\n* a\n    - a%%<}\n3) a\ni) x{.c}\n[a]: /u![*}\n= a\\^[\\,\n* a}\\~\\*",
  "|= a |{*\\+(/u)\n  - a\n[a]: /u\\+\n- a\\[\\![^^]",
  ":::[^[^^]\n  > a\\![^^]\n::: |%%*}\n- a*}\na.  x\n[^a]: x\n  : d\n3) a\\=-}\\-\n. a\n```\n    - aa{/\n  a",
  "3) a\n| ^ | < |\n|\\![^^]\n1. a'\\[(",
] as const

describe('carve-js#6292: Stage B footnote-reference sigil repair', () => {
  it('escapes a literal sigil before a tree footnote reference', () => {
    expect(writeWithDiagnostics(parse('x\\![^^]'))).toEqual({ source: 'x\\![^^]\n', diagnostics: [] })
  })

  it.each(loggedInputs)('keeps logged input %j inside both writer gates', (source) => {
    const gates = checkGates(source)
    expect(gates.failure).toBeNull()
    expect(gates.losses).toBeNull()
    expect(checkWriter(source)).toBeNull()
  })
})
