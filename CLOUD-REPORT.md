# Report: Markdown export and GFM import (carve-js)

Base: `main` at b0d2cd52. Branch: `cloud/b45-js-md`.

## What changed

1. **The start of an export does not read as frontmatter.** The rule by which the importer reads frontmatter moved,
   unchanged, from `import/src/hub-markdown-patches.ts` to `src/markdown-frontmatter.ts`; importer and exporter both
   use it. Where the file gets no frontmatter and its start matches, a break on the first line becomes `***`, any
   other line gets a backslash (behind a byte-order mark, if there is one).
2. **An abbreviation span around the term uses the definition.** The span counts where its `<abbr>` is written and
   the term is all of its content, also inside marks and links (as in carve-rs). A footnote, more text, another term
   or another expansion does not count.
3. **A row with excess cells is `degraded`.** One word in `import/src/gfm-table-excess.ts`, and the one existing
   expectation that the task names (`import/test/table-excess-cells-9004.test.ts`).

A separate test commit holds CC-9713 to CC-9717 with output and diagnostics
(`test/shared-markdown-cases-9034-9035.test.ts`).

## Changelog lines

- Markdown export: a thematic break or a line `+++` at the start of a file without frontmatter no longer reads as frontmatter; the break is written as `***` and the line gets a backslash.
- Markdown export: an abbreviation definition is no longer reported as dropped when an `abbr` span with the same expansion holds just its term.
- GFM import: the entry for a table row with more cells than its header says `fidelity: degraded` instead of `dropped`, because the row keeps its first cells.

## Tests

The new tests failed before each fix, except the cases that pin unchanged behavior.

| Check | Result |
|---|---|
| `npx vitest run` (all of `test/`) | 24553 passed, 40 skipped; 1036 files passed, 1 skipped |
| `npx vitest run --root import` | 3872 passed, 7 failed |
| the two Djot files of those 7 failures, on `main` | the same 7 fail |
| the same two files on the branch with `CARVE_DJOT_MOCK=1`, as `npm test` in `import` runs them | 9 passed |
| `npm run -s test:cli` | 276 passed, 2 skipped |
| `npx tsc --noEmit`, also for `import` and `proptest` | no errors |
| eslint with the file list of `npm run lint` | no problems |
| `npx tsx scripts/check-type-ratchet.ts` | unknown 899, assertions 793, nonNull 2231: equal to the baseline |
| `npm run -s check:runtime-cycles` | no new cycle |
| `npm run build` | succeeds |

### Generator for point 1

20,000 distinct documents of 1 to 6 blocks (breaks, `+++` lines, definitions, metadata blocks, paragraphs and a few
others), exported with `main` and with the branch and imported again as GFM. The script is not in the repository.

| | Documents |
|---|---|
| with real frontmatter, all with the same bytes on both | 2030 |
| text read as a metadata block, `main` | 2433 |
| text read as a metadata block, branch | 0 |
| output changed | 2433, exactly those that `main` got wrong |
| output changed without the problem | 0 |
| changed, and the first block reads back as another type | 0 |

### Output of the spec repository before and after

- All 12 `.crv` files (spec `main`): no difference in output or diagnostics.
- Additionally 16,288 Carve and Markdown texts from `spec/0.2/conformance`, each read as Carve: 16 differences.
  - 12 have a leading `+++` paragraph that a later `+++` line closes, now `\+++` (point 1).
  - 4 have an `abbr` span that carries the expansion of a definition, so that report is gone (point 2); the output is the same.

### Time of the Markdown export

Ordinary document of 131,144 bytes, median of 70 runs, interleaved. The engine that is loaded second is always the slower
one, so both orders were measured. No difference beyond that.

| Loaded first | `main` | branch |
|---|---|---|
| `main` (4 rounds) | 98.8 to 101.3 ms | 99.7 to 106.9 ms |
| branch (2 rounds) | 103.3 to 107.4 ms | 101.3 to 101.9 ms |

A document of 126,505 bytes that starts with a break and never closes it: 107.5 ms on `main`, 106.0 ms on the branch.

## Repro

After `npm run build`:

```sh
r() { printf "$1" > /tmp/r.crv; node dist/cli.js render --to markdown --strict-losses /tmp/r.crv; echo "[exit $?]"; }
r '*[A]: x\n\n***\n\nk: A\n\n***\n'
r '*[A]: x\n\n+++\nk = A\n+++\n'
r '*[A]: x\n\n[A]{abbr=x}\n'
printf '| a | b |\n|---|---|\n| 1 | `x | y` |\n' > /tmp/r.md
node dist/cli.js import --from gfm --strict-losses /tmp/r.md; echo "[exit $?]"
node --input-type=module -e "
import { readFileSync } from 'node:fs'; import { importDocument } from './dist/import.js'
console.log(JSON.stringify(importDocument(readFileSync('/tmp/r.md', 'utf8'), { from: 'gfm' }).diagnostics.filter(d => d.channel === 'render-loss')))"
```

Output:

```text
***

k: <abbr title="x">A</abbr>

---
[exit 0]
\+++
k = <abbr title="x">A</abbr>
+++
[exit 0]
<abbr title="x">A</abbr>
[exit 0]
carve[render-loss]: /tmp/r.md: the import lost content
/tmp/r.md:3:1: error import-structure-repaired Table row 2 has more cells than its header; dropped: y`
[exit 1]
[{"code":"import-structure-repaired","severity":"warning","channel":"render-loss","message":"Table row 2 has more cells than its header; dropped: y`","foreignType":"tableRow","sourceLine":3,"fidelity":"degraded","confidence":"exact","range":{"startOffset":20,"endOffset":35}}]
```

## Points of the task that did not match

- carve-rs is not on its `main` yet. The comparison used the head of its pull request 6512 (92872fb), read only, not run.
- `npx vitest run --root import` has the 7 expected failures. They need `CARVE_DJOT_MOCK=1`.
- Two differences from carve-rs, by reading its code:
  - `[[A][u]]{abbr=x}` with no definition for `u`: the file shows `[A][u]` in the `<abbr>`, which is more than the
    term, so carve-js reports the definition. carve-rs takes it as a use.
  - A byte-order mark in front of a text line `---`: carve-js writes a backslash, so it stays text. carve-rs writes `***`,
    which turns the text into a break.

## Still open

- **Importer, older than this work and not fixed here:** the rule for closed frontmatter takes exponential time on CRLF
  input. `---\r\nk: a\r\n` followed by `b\r\n` lines without a closing fence took 95 ms for 20 lines and 326 ms for 22
  on `main`. `\r\n?|\n` can split each CRLF in two ways; `\r\n|\r(?!\n)|\n` would not. The Markdown export drops CR
  from its text, so the export does not run into it.
- The pinned spec does not hold CC-9713 to CC-9717 yet. Once it does, the added test file repeats them.
- Not done, as instructed: codex review, pull request, CI result, `CHANGELOG.md`.

DONE
