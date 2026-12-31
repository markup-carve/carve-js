# Report: cloud/b9-js-small

Base: `origin/fix/included-files-writer-lint` (90d0f8a). One commit per part. `src/import`, `carve ast`, `carve flatten` and `CHANGELOG.md` are untouched.

## What changed

### 1. carve-js 7082: hosts without `TextEncoder.encodeInto`

The bug was on the base. `src/positions.ts` picks the check for one part of a long source once, when the module loads: `encodeInto` where the host has it, `encode` otherwise. The hot path is unchanged where `encodeInto` exists. There is no other use of `encodeInto` in `src`, `lint`, `extensions`, `cli`, `import`, `migrate` or `upgrade`.

Host functions that the engine uses since 0.2.4 and not in 0.2.3 (built-in names in the published bundles of both, and a bundle of the base):

| Function | Where | Fallback |
|---|---|---|
| `TextEncoder.prototype.encodeInto` | `src/positions.ts` | now `encode` |
| `Array.prototype.with` (ES2023) | `src/write-table-repair.ts:498` | none; reached only by the repair of a table |
| `Object.getOwnPropertyDescriptors` (ES2017) | `src/snapshot.ts:7` | none |
| `Object.isExtensible` (ES5) | `src/write-fixed-slots.ts:7` | none needed |
| `crypto.getRandomValues` | `src/html-placement.ts:92` | already falls back to `Math.random` |

`Math.clz32` and `Math.imul` are new in `dist/cli.js` only, and not from the source of this repository. `structuredClone`, `isWellFormed`, `toWellFormed` and `TextDecoder` with `fatal` and `ignoreBOM` were needed by 0.2.3 already. The comparison is by name, so a new use of a method that 0.2.3 called elsewhere does not show. I left `Array.prototype.with` alone; a host without ES2023 would need a change there.

### 2. carve-js 7071: `comment-in-reference-label`

The bug was on the base. A label ends at the first `]`, so one that holds a comment starts behind the last `]` in front of it, as `][` or as `[^`. `lint/label-scan.ts` now looks for that start in the text since the previous comment, which passes over the paragraph once in all. Without such a start the comment gets no read of the paragraph. It is still charged one read, so the read limit runs out at the same place.

Time of `lint`, best of three, in ms, for `![^[ %% ]` on each line:

| Lines | 0.2.3 | 0.2.4 | base | branch |
|---|---|---|---|---|
| 200 | 11 | 149 | 143 | 12 |
| 800 | 12 | 343 | 313 | 25 |
| 1,600 | 16 | 616 | 661 | 64 |

The rest of the distance to 0.2.3 is mostly the parser: 3,200 such lines take 78 ms to lint and 61 ms to parse on the branch.

Findings, base against branch, all rules:

- 3,642 documents (specification examples, `test/fixtures`, property test corpus): no difference, 34 findings of this rule.
- 20,000 generated paragraphs of brackets, notes, images, comments and code: no difference, 932 findings of this rule.
- 240 generated documents of up to 4,000 tokens: 3 differ. They are past the read limit, where one read may be charged as several; a skipped read is charged as one. With the limit removed from both engines all 240 agree. With the limit, each engine differs from that unlimited result in 30 of the 240.

### 3. carve-js 7003: row with an open code span and a quoted title

This bug no longer exists on the base: commit 07faaa5 fixed it and added `test/row-code-span-attribute-7003.test.ts`. The engine code is unchanged here; the commit adds seven more rows whose HTML is the same in carve-rs.

The clause is **C2-B-169**: a pipe is no separator when it stands between a backtick run and its matching closing run on the same line. **C2-B-166** applies it to the closing pipe, so the line is no row, and **C2-B-168** makes it text. C2-I-005 ("of two atoms the one that starts first wins") is the same rule for inline content.

Compared with `@markup-carve/carve-wasm` 0.2.4 on 120,000 generated rows (three seeds) with backticks, quotes and attribute blocks: 3,717 differ. All of them have one of two shapes, and neither is the shape of the issue:

- An escaped pipe in a quoted value of the row attribute, such as `| a |{t="b\|c"}` (3,625 rows, of which 18 hold the second shape too). carve-js gives a paragraph, carve-rs a table. An existing test (`test/evidence-defects.test.ts`, C2-B-166) pins the paragraph, so I did not change it. C2-B-166 does not count a pipe inside a quoted value, which reads more like the table. carve-js also reads `| a | b |{t="b\|c|d"}` as a row. The specification should decide.
- Two glued blocks in a cell prefix, of which a pipe cuts the second: `|{k="v"}{k="|"}|` (92 rows with this shape alone). carve-js puts the first block on the cell, carve-rs keeps both as text (C2-B-171).

### 4. Property test, seed 1794696020, case 7392

Reproduced with the `lint` target (case seed 1051505401, 4,096 characters). The cause is the rule of part 2: each comment behind an open image or note read the whole paragraph again until the read limit was used up, so the time grew with the square of the length up to there. The fix of part 2 covers it, so the commit holds only tests: the case in `proptest/regressions/lint-comments-in-open-brackets.crv`, and a reduced input in `lint/label-comment-scaling.test.mjs`:

```crv
![x
*^[[=
 %% a[ ]
```

- Case 7392 in fresh processes: base 6 of 6 runs report `lint-superlinear`, branch 0 of 6.
- The nightly command for `lint` (`--seed 1794696020 --minutes 1 --max-bytes 4096`) on the branch: 18,920 cases, 0 findings.

## Repro

carve-js 7082, `encodeInto` deleted before the import:

```console
$ node repro.mjs dist/index.js      # 0.2.4 from npm
127 format 127 characters; findings 0
128 TypeError: ENCODER.encodeInto is not a function
$ node repro.mjs branch.mjs         # bundle of this branch
127 format 127 characters; findings 0
128 format 128 characters; findings 0
```

Case 7392 (`check('lint', source, random(1051505401))` of `proptest/check.ts`):

```console
base:   {"kind":"lint-superlinear","detail":"6.00, 27.99, 167.96 ms"}
branch: null
```

## Tests

| Command | Result |
|---|---|
| `npx vitest run`, 160 files on lint, table, row, cell, block, position and bytes | 2,373 passed, 13 skipped |
| `npx vitest run`, the other files of `test/` | 21,803 passed, 27 skipped |
| `npx vitest run --config lint/vitest.config.mjs` | 973 passed |
| `npm run test:proptest` | 83 passed |
| `npx tsc --noEmit` (after `npm run build`) | no error |
| `npm run lint` (whole repository) and `npx eslint` on the changed files | no error |
| `npx tsx scripts/check-type-ratchet.ts` | unchanged: 899, 793, 2,230 |
| `check-mock-isolation.mjs`, `check:runtime-cycles` | pass |

The skipped tests were skipped before; none was changed. The tests of part 1 and the three new scaling tests failed on the old code. The new finding tests of part 2 and the new rows of part 3 pin behavior that was already right.

Not run: GraalJS itself (only Node 22 with `encodeInto` removed), carve-php, the CLI and upgrade suites, `npm run test:perf`, the other targets of the nightly property test, and Node 26, which CI uses for it.

## Points of the task that did not match

- Part 3: already fixed on the base, so there is no code change.
- Part 4: no fix of its own; part 2 fixes the cause.
- Part 2: "once per paragraph" holds for the search for a label start. A comment that a label can really hold is still read on its own.

## Still open

- Lines that do start a label in front of each comment cost what they cost in 0.2.4: 1,600 lines of `![[^a %% ]` take 465 ms (0.2.3: 17 ms), and 1,600 of `^[ ![x][a %% ]` take 546 ms (0.2.3: 23 ms). The time is bounded and grows no faster than the length. One read for all comments would give other findings, since each comment read as text changes what follows it.
- The two differences from carve-rs in part 3.
- `Array.prototype.with` on hosts without ES2023.

## Changelog lines

- Fixed: `format`, `lint` and the imports no longer throw on a source of 128 characters or more where the host's `TextEncoder` has no `encodeInto`, as in GraalJS with a small polyfill.
- Fixed: `lint` no longer reads the paragraph again for each comment on a paragraph with many comments inside unclosed images and notes.
- Part 3 needs no new line; the fix came with an earlier commit.
- Part 4 is covered by the second line.

DONE
