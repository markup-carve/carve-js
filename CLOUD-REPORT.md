# Report: three small fixes in carve-js

Base: origin/main `f7bfff9`. Shared cases read from the specification repository, main `e627c85`. The pin of this repository is the tag 0.2.4 (`b95d5dd`).

## What changed

1. **Extension list beside root data (carve 8935, CC-9624): fixed.** `src/write-text-losses.ts`: the `data` of the document node no longer counts as a use of a declaration.
2. **Line about escaped raw HTML (carve 8872): fixed, all four cases.** All four were open on the base. The render now records the escape where it writes it; the second parse of the source in `cli/source-input.ts` is gone. A failed renderer and a note dropped from the output take the record back. The run prints the line on every exit.
3. **Bare `<span>` in the HTML import: not changed.** The shared case `row-elements-span` (`conformance/import/html/rows.json`, C2-M-035 and C2-M-044) has the input `<span>x</span>` and expects `[x]{}`. C2-M-056 and C2-M-057 make the element a `span` node, reported with `import-element-mapped`, and say that an importer does not choose another treatment. `test-html-80eafc4bae` and `test-html-f06bb50030` expect the brackets too, and UPGRADING.md of the specification lists `<p><span>z</span></p>` as `[z]{}`. An empty `<span></span>` is already left out.

## Changelog lines

- Writer: a declared extension that only the data of the document uses is reported at `/extensions`, beside the entry of that data.
- CLI: `carve render` prints the line about escaped raw HTML for included files and when a later file cannot be read, and no longer for an unused footnote or under a profile that degrades raw HTML.

## Expectations that changed

- `test/writer-extension-list-8935.test.ts`: the one that the task names.
- `test/writer-loss-places-8621.test.ts` (three rows) and `test/writer-caret-hard-break-8287.test.ts` (one row): not named by the task. They hold the tree shape of CC-9624, so the fix cannot be made without them. Each gains `/extensions`; no entry was removed.
- `scripts/corpus-held.ts`: **one new hold, CC-8780, please review.** The pinned case says that the report is complete without `/extensions`. Main of the specification has corrected that case to what the engine now writes. The hold fails as stale when the pin moves, and then goes.

C2-W-167 itself is not in the tag 0.2.4, only on main. In 0.2.4 the nearest rule is C2-W-117, "No such loss is silent."

## Repro

CC-9622 to CC-9628, `writeWithDiagnostics` on the trees of `C2-W-167.json`. Before, CC-9624 gave only `/data/org.example.notes`; the other six passed already. After:

```text
CC-9622 ok ["field-unspellable /extensions"]
CC-9623 ok ["field-unspellable /extensions"]
CC-9624 ok ["field-unspellable /extensions","field-unspellable /data/org.example.notes"]
CC-9625 ok []
CC-9626 ok []
CC-9627 ok ["field-unspellable /extensions"]
CC-9628 ok []
```

Standard error of the built CLI after the fix. `inc.crv` includes `raw.crv`, which holds a raw HTML block; `note.crv` has raw HTML in a footnote that nothing refers to:

```text
$ carve render --includes inc.crv
carve: raw HTML escaped; pass --raw-html to allow it
$ carve render note.crv
$ carve render --profile=article raw.crv
raw.crv:3:1: warning profile-construct-degraded Degraded a construct the profile "article" does not allow: raw_block.
$ carve render --profile=comment raw.crv
raw.crv:3:1: warning profile-construct-degraded Degraded a construct the profile "comment" does not allow: raw_block.
$ carve render raw.crv missing.crv
carve: raw HTML escaped; pass --raw-html to allow it
carve[input-unreadable]: missing.crv: Error: ENOENT: no such file or directory, open 'missing.crv'
```

## Tests

- New: `cli/test/raw-html-notice-8872.test.ts` (12; 5 failed before the fix) and `test/raw-html-escaped-8872.test.ts` (8, written after the fix).
- CLI suite: 248 passed, 2 skipped.
- Main suite in two runs. 533 files that touch the change: 15451 passed, 28 skipped, 4 failed; the 4 are the expectations above, and their two files pass after the update (the whole set was not run again, only test files changed since). The other 473 arguments (472 files): 8703 passed, 12 skipped.
- `test/corpus.test.ts` is in the first run and passes with the new hold.
- eslint on src, cli, scripts, public, lint, import and the changed test files: clean. Type checks of the root, proptest and upgrade/engine-0.1: clean. Type ratchet and runtime cycles: no increase, no new cycle. `npm run build`: passes.
- Not run: the importer, lint, upgrade and extension-migration suites, the browser and stress tests, and eslint on the unchanged test, migrate, proptest and upgrade files.

## Comparison and time

- All 1322 `.crv` and `.md` files of the specification repository: HTML, formatted source, written source and all reports are identical before and after.
- 128 KB, median in ms, before and after (two runs each):

| Input | Render | Write | Built CLI `render` |
|---|---|---|---|
| ordinary document | 25.7, 25.0 / 24.3, 26.0 | 190, 188 / 198, 194 | 265 / 267 |
| raw HTML block repeated | 12.9, 12.4 / 13.4, 12.2 | 109, 119 / 107, 106 | 262 / 236 |

The write trees carry a declaration and root data, so they take the changed path. The differences are within the noise, apart from the CLI on raw HTML, which saves the second parse.

## Still open

- **The rest of C2-W-167.** On main of the specification, 32 more cases expect `/extensions` where only the data of a node (CC-8782) or a node written as its fallback (such as CC-8656, CC-9339, CC-8368) uses the declaration. The engine reports only the node. The pinned 0.2.4 cases state the opposite, so this belongs to the next pin move: in `usedNames`, count only extension nodes with a `source`, and no data. That was not tried.
- CC-8561 and CC-8562 also lack the entry of the node in my script, before and after. The pinned corpus test passes them, so my script probably does not register their extension; not checked further.

DONE
