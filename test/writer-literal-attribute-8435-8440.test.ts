// C2-W-125, case one: the brace that swallowed a node takes the backslash, whatever else stands on its line.
import { describe, expect, it } from 'vitest'
import { format } from '../src/index.ts'

const TAGS = `\\{${Array.from({ length: 200 }, () => '#a').join(' ')}}*x*`
const CASES: [string, string][] = [
  ['\\{#a}*x*', '\\{#a}*x*'], ['\\{#a\\}*x*', '\\{#a}*x*'], ['> \\{#a}*x*', '> \\{#a}*x*'], ['- \\{#a}*x*', '- \\{#a}*x*'],
  ['*x* \\{#a}', '*x* \\{#a}'], ['a\\{#a} /x/', 'a\\{#a} /x/'], ['\\{.b #a}`c`', '\\{.b #a}`c`'],
  ['\\{#a}\\{#b}*x*', '\\{#a}\\{#b}*x*'], ['\\{k=`a`}*x*', '\\{k=`a`}*x*'], [TAGS, TAGS],
  ['{\\{#a--\\_}\\{#x}--', '{\\{#a--\\_}\\{#x}--'],
  ['--{k=\\[`}`', '--\\{k=[`}`'], ['...{k=\\[`}`', '...\\{k=[`}`'], ['--{k=\\*`}`', '--\\{k=*`}`'],
]

describe('an attribute block that stands as text beside another construct', () => {
  it.each(CASES)('escapes the opening brace of %j', (source, expected) => {
    expect(format(source)).toBe(`${expected}\n`)
    expect(format(`${expected}\n`)).toBe(`${expected}\n`)
  })
})
