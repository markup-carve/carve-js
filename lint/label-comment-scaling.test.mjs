import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { lint } from './lint.ts'
import { describeGrowth, growth } from './scaling.mjs'

// A comment in a label is read again as text. The open images and notes around it take many passes per read, which the
// budget has to count, and the reads fold no label when the content has no reference.
const quote = (depth) => '> '.repeat(depth)
const PART = [
  quote(50) + '~~~\\`{=\\{=<a:b>\\+@}\\-\\#}![{{%\\,\\,{#<',
  '@#}<a:b>|%%\\*/`=}{\\:n[\\~`\\/`{#%%{#-![{/\\~/}*\\^\\~',
  quote(50) + '%% a*}-^[/<a:b>=}*\\#}{-]@{=-<a:b>`a`\\_\\,-}{.c}] >-\\+|\\=\\~\\,<a:b>\\+}\'\\=[<%%"{.c}\\~\\/{\\~]""-[^\\,\\^[{-{/ @<\'%%\\^(/u)a=}@a/}%}[a*\\/ %}/',
  '<%}}[[^\\^{{.c}{#\\_#}<^[[*}^[*}/*{.c}@\\/\\-@\\-%}\\`"a[^\\+\\=(/u)"|"a{=\\^{*\'<\\+[{:n[{%\\-"\\~#}',
  quote(80) + '|-|}[^{=a/]%%\\^`a`\\,\\~#}a{.c}*^[\\+}![#}%}{#/|*}\\=[\\,![[ =}\\~\\=/*',
].join('\n')

describe('comments in labels in linear time', () => {
  // The parse of these copies grows linearly past a bounded number of passes, so a lint that keeps its multiple does too.
  it.each([16, 32, 64])('lints %i copies of open images and comments in a small multiple of the parse time', (copies) => {
    const source = PART.repeat(copies)
    const measured = growth((work) => work(source), [parse, lint], 7)
    expect(measured.ratio, describeGrowth(measured)).toBeLessThan(7)
  }, 120_000)

  // carve-js#7071: no label can start behind the last `]` of these lines, so none of the comments needs a read.
  it.each([200, 800])('lints %i lines of a comment in open notes and images in a small multiple of the parse time', (lines) => {
    const source = '![^[ %% ]\n'.repeat(lines)
    const measured = growth((work) => work(source), [parse, lint], 7)
    expect(measured.ratio, describeGrowth(measured)).toBeLessThan(7)
  }, 120_000)

  // Reduced from a property test case: every pair of lines leaves an image and a note open around a comment.
  it('lints open images and notes over many short lines in a small multiple of the parse time', () => {
    const source = '![x\n*^[[=\n %% a[ ]\n'.repeat(24)
    const measured = growth((work) => work(source), [parse, lint], 7)
    expect(measured.ratio, describeGrowth(measured)).toBeLessThan(7)
  }, 120_000)
})
