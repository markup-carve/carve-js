// Every input of the contract (upgrade-contract.md, extracted into contract.json) against the
// tool: a rewrite or an escape gives the contract's output and the self-check passes, a report
// entry leaves the text and is named, and a `none` entry changes nothing.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'

interface Case {
  id: string
  class: 'rewrite' | 'escape' | 'report' | 'none'
  inputs: string[]
  outputs: string[]
}

const cases = JSON.parse(readFileSync(join(import.meta.dirname, 'contract.json'), 'utf8')) as Case[]

/** U-053: the contract's input is also a one-item loose list, so U-021 explains a difference. */
const WITH_REPORT = new Set(['U-053#0'])
const WITH_PARAGRAPH_TRANSFORM = new Set(['U-015#0', 'U-102#1', 'U-129#2', 'U-129#7',
  'U-235#0', 'U-237#0', 'U-238#0'])
const WITH_TASK_TRANSFORM = new Set(['U-117#0', 'U-117#1', 'U-117#2'])
const UNVERIFIED_REPORTS = new Set([
  'U-059#0', 'U-060#0', 'U-061#0', 'U-130#0', 'U-130#1', 'U-130#2', 'U-130#3',
  'U-132#0', 'U-134#0', 'U-147#0', 'U-154#0', 'U-160#0', 'U-160#1',
  'U-169#0', 'U-195#0', 'U-206#2', 'U-209#0', 'U-209#1', 'U-209#2', 'U-209#3',
  'U-221#0', 'U-221#1',
  'U-221#2', 'U-251#0', 'U-252#0',
  'U-248#0',
  'U-262#0', 'U-263#0', 'U-264#0', 'U-271#0', 'U-283#0', 'U-289#0',
  'U-291#0', 'U-292#0', 'U-301#0', 'U-302#0', 'U-303#0', 'U-362#0', 'U-364#0',
  'U-370#0', 'U-371#0',
])

/**
 * Inputs where the 0.2 engine or the 0.1 engine does not do what the contract states. Each is in
 * _SPEC_GAPS.md under "Contract entries that do not hold"; the test pins what the tool does.
 */
const DOES_NOT_HOLD: Record<string, { output?: string; entry?: string; check: string }> = {
  // 0.1 makes this one-item list loose, which is U-021.
  'U-046#1': { entry: 'U-021', check: 'explained' },
  'U-206#1': { output: '{#A}\n# A [A A ](#A)\n', entry: 'U-366', check: 'pass' },
  // Left as it is, 0.2 writes the key as `loose=""` on the list, so the tool removes it (U-020) and reports U-021.
  'U-021#0': { output: '- Note text.\n', entry: 'U-021', check: 'explained' },
  // 0.1 opens a second anonymous div at the last line; 0.2 closes the outer block there. Runs that shrink
  // toward the inside keep the 0.1 nesting (U-049), as for U-219#0 and U-219#1 (tests/corpus/68-nested-containers-3.crv).
  'U-114#4': { output: '::::: note\nbody\n::::\nafter\n:::\n', entry: 'U-049', check: 'pass' },
  'U-219#0': { output: '::::\n:::\n', entry: 'U-049', check: 'pass' },
  'U-219#1': { output: '::::\nOuter\n\n:::\nInner\n:::\n::::\n', entry: 'U-049', check: 'pass' },
  // carve#7271 (C2-B-119): 0.2 opens a div on a glued name, which 0.1 read as text, so U-104 escapes the line.
  'U-054#3': { output: '\\:::note\nbody\n:::\n', entry: 'U-104', check: 'pass' },
  'U-219#2': { output: ':::::\n\\:::e\n::::\nq\n:::\nafter\n', entry: 'U-049', check: 'pass' },
  'U-219#3': { output: '- :::::\n  \\:::e\n  ::::\n  :::\nl\n', entry: 'U-049', check: 'pass' },
  'U-219#4': { output: '> :::::\n> \\:::e\n> ::::\n> q\n> :::\n\nafter\n', entry: 'U-049', check: 'pass' },
  // Freeze candidate 6 restores the 0.1 reading of these inputs, so both engines agree and nothing is reported:
  // C2-I-089 makes a reference in an inline note text, and C2-H-058 withholds an authored rowspan.
  'U-154#0': { output: '^[ [^1]]\n\n[^1]: n', entry: 'U-005', check: 'pass' },
  // Candidate 8 rows the tool reaches with an older entry or spelling (_OPEN.md, upgrade). The 0.2 HTML still holds.
  'U-216#1': { output: '{.c}\n![a](x.png)\n', entry: 'U-216', check: 'pass' },
  'U-207#0': { output: 'Text[^a]\\{.c}{#i}.\n', entry: 'U-207', check: 'pass' },
  'U-184#0': { entry: 'U-019', check: 'explained' },
  'U-360#0': { output: '{{ a.txt @code }}\n\n^ cap\n', entry: 'U-138', check: 'pass' },
  'U-361#0': { output: ':: t\n: d\n  %%%\n  %%%\n: d2\n', entry: 'U-129', check: 'pass' },
  // C2-B-109 now closes a comment under partial quote prefixes. These four sources already preserve the old HTML.
  'U-129#8': { check: 'pass' }, 'U-129#9': { check: 'pass' },
  'U-129#10': { check: 'pass' }, 'U-129#11': { check: 'pass' },
  'U-363#0': { output: 'a {%%}’word\n', entry: 'U-190', check: 'pass' },
  'U-165#2': { check: 'pass' },
  'U-215#0': { check: 'pass' },
  // U-434 and U-437 write a spelling for these report shapes now.
  'U-163#0': { output: '- [ ] q', entry: 'U-434', check: 'explained' },
  'U-209#0': { output: '> quoted\n>\n> - item\n>\n> more\n', entry: 'U-437', check: 'pass' },
  // carve#6508 (C2-B-234, C2-B-149): an unindented line ends a caption or a term in 0.2 too, so these inputs already
  // keep the 0.1 HTML and the blank line of the contract changes nothing.
  'U-010#0': { check: 'pass' }, 'U-106#0': { check: 'pass' }, 'U-106#1': { check: 'pass' }, 'U-107#0': { check: 'pass' },
  // carve#6762 (C2-H-043): 0.2 writes a leading tab of a line block as four `&nbsp;`, as 0.1 did, so nothing is reported.
  'U-130#0': { check: 'pass' },
  // carve-js#5848 (C2-B-182, C2-B-213): the separator alignment moves into the head cell's brace block, and the `=` that
  // 0.1 read as cell text stays text, so the 0.1 HTML holds.
  'U-167#0': { output: '|={<} =|\n', entry: 'U-055', check: 'pass' },
}

/** U-014, U-015, and U-113#1 produce source that 0.1 reads differently on a second run. */
const NOT_IDEMPOTENT = new Set(['U-014#0', 'U-015#0', 'U-113#1',
  'U-207#0', 'U-228#0', 'U-228#1', 'U-228#2'])

function entries(input: string): string[] {
  return upgrade(input).records.map((record) => record.entry)
}

describe('the contract', () => {
  for (const entry of cases) {
    entry.inputs.forEach((input, index) => {
      const key = `${entry.id}#${index}`
      const known = DOES_NOT_HOLD[key]
      if (known !== undefined) {
        it(`${key} does not hold as stated`, () => {
          const result = upgrade(input)
          expect(result.output).toBe(known.output ?? input)
          expect(result.check).toBe(known.check)
          if (known.entry === undefined) expect(entries(input)).toEqual([])
          else expect(entries(input)).toContain(known.entry)
        })
      } else if (entry.class === 'rewrite' || entry.class === 'escape') {
        it(`${key} gives the output of the contract and keeps the HTML`, () => {
          const result = upgrade(input)
          expect(result.output).toBe(entry.outputs[index])
          expect(result.check).toBe(WITH_REPORT.has(key) || WITH_PARAGRAPH_TRANSFORM.has(key)
            || WITH_TASK_TRANSFORM.has(key) ? 'explained' : 'pass')
          expect(entries(input)).toContain(entry.id)
        })
      } else if (entry.class === 'report') {
        it(`${key} is reported`, () => {
          const result = upgrade(input)
          const expectedOutput = key === 'U-133#0' ? '- [ ] {% %}' : (entry.outputs[index] ?? input)
          expect(result.output).toBe(expectedOutput)
          if (key === 'U-133#0') expect(entries(input)).toContain('U-122')
          else expect(entries(input)).toContain(entry.id)
          if (UNVERIFIED_REPORTS.has(key)) {
            expect(result.check).toBe('mismatch')
            expect(entries(input)).toContain('upgrade-mismatch')
          } else expect(result.check).not.toBe('mismatch')
        })
      } else {
        it(`${key} reads the same and is left alone`, () => {
          const result = upgrade(input)
          expect(result.output).toBe(input)
          expect(result.check).toBe('pass')
        })
      }
      const stability = NOT_IDEMPOTENT.has(key)
        ? 'is changed again by a second run (U-018 reads the output)'
        : 'is stable under a second run'
      it(`${key} ${stability}`, () => {
        const first = upgrade(input).output
        const second = upgrade(first).output
        if (NOT_IDEMPOTENT.has(key)) expect(second).not.toBe(first)
        else expect(second).toBe(first)
      })
    })
  }

  it('covers the 265 source rows of the upgrade map', () => {
    expect(cases.length).toBe(265)
  })
})
