# Report: rulings on report paths, quotes, nested renderers and GitHub anchors

Base: `origin/main` at 6bd4ddef. One commit per point. Every case reproduced on the base before the fix. The spec pin is unchanged.

## What changed

1. **Report over an included file (carve#9003, C2-T-015).** `render` (HTML and exports), `ast` and `diagnostics` compare the report paths with the files the includes read, once the includes are resolved and before the product or a loss line is written. A match ends the run with `usage`, status 2, and no report is written. Files are compared as C2-T-015 compares inputs. Code: `cli/source-input.ts`, `cli/run.ts`.
2. **Quote behind `=` (carve#8989, C2-I-104).** Behind `=` only whitespace, a hard break, the end, a closing mark or a closing bracket closes the quote. Behind `:` nothing changes. The rule is in `data/smart-punctuation-ahead.json` in the form of the spec diff; the parser, the writer and `smartTypographyTree` share `src/quote-rule.ts`. The upgrade tool had its own copy (U-451) and follows. The importers have no copy of the rule: they write through the writer.
3. **Nested renderer calls (carve-rs#6478, C2-X-092).** At most 256 calls nest. The node whose call would be deeper writes its fallback and `extension-renderer-failed` is reported. Siblings do not count. Code: `src/html-extensions.ts`.
4. **GitHub anchors in the folder import (carve#8832).** `--from gfm --directory` and the import of one file use one function with the six steps of the last comment. `--from markdown` keeps its result. Code: `import/src/heading-anchors.ts`, `import/src/heading-fragment-case.ts`, `cli/directory-import.ts`, `docs/cli.md`.

## Measured before the change: a renderer that returns its own node

| Content | Base | Now |
|---|---|---|
| the node itself | 1 call, fallback, reported | 256 calls, fallback of the innermost, reported |
| the node in a quote | 2 calls, 1 quote around the fallback | 256 calls, 256 quotes |
| the node in 8 quotes | 2 calls, 8 quotes | 256 calls, 2,048 quotes, 20 ms |

The crash of the ticket does not reproduce in carve-js: an older guard stopped the same node at the same depth. The guard differed from the clause in two ways: it stopped after one or two calls, and the call around the repeated node failed instead of the repeated node. A renderer that returned a fresh copy of its node each time ran 3,816 calls on the base; it ends at 256 now. The limit holds with much less than the default call stack: 256 calls with 30 quotes, 30 inline marks or 200 elements around each also pass with `node --stack-size=200`, and with a table around each at 400 (default: 984).

## Repro

The commands run `dist/cli.js` of each version on the files of the tickets.

```text
$ carve render main.crv --report-includes child.crv; echo "status $?"; cat child.crv
base: <p>Main</p> <p>Child text</p>, status 0, child.crv holds the report
now:  carve[usage]: the report child.crv cannot replace the included file /tmp/.../child.crv
      status 2, child.crv holds "Child text"

$ echo 'path="./data", ext=".crv" and sep=",". "Note:", he said' | carve render
base: <p>path=”./data”, ext=”.crv” and sep=”,”. “Note:”, he said</p>
now:  <p>path=“./data”, ext=“.crv” and sep=“,”. “Note:”, he said</p>

$ carve import --from gfm --directory in --output out
base: a.crv: [a](#X) [b](#x-1)   b.crv: [c](a.crv#X) [d](a.md#x-1)    c.crv: [a](#x-2)
now:  a.crv: [a](#X) [b](#X-2)   b.crv: [c](a.crv#X) [d](a.crv#X-2)   c.crv: [a](#x-3)
(c.md has three headings "# x" and the link [a](#x-2); the import of c.md alone gives [a](#x-3) too)
```

## Tests

New tests, failing before the fix: `cli/test/report-paths.test.ts`, `test/quote-behind-colon-8728.test.ts`, `test/quote-behind-equals-generated.test.ts`, `test/renderer-call-limit-6478.test.ts`, `cli/test/directory-import.test.ts`, `import/test/gfm-heading-anchors-8811.test.ts`. For points 1 and 2 the new tests were run against the old code and failed there, except the generated documents of point 2 and the two added rows in `upgrade/test/closing-quote-8728.test.ts`: those guard consistency and were only run with the fix. The old behavior of points 3 and 4 was measured with scripts and the CLI; their new test files were not run against the old code.

| Command | Result |
|---|---|
| `npx vitest run` in 3 shards | 24,435 passed, 40 skipped |
| `npm run test:cli` against the built CLI | 275 passed, 2 skipped |
| `npm --prefix import test` | 3,828 and 9 passed |
| `npm --prefix upgrade test` | 4,239 passed, 2 skipped |
| `npm run test:lint` | 973 passed |
| `npm run test:migrate` | 99 passed |
| `npm run test:proptest` | 83 passed |
| `npm run check:migration-matrix` | 16 passed |
| `npm run test:streaming`, shards 1 and 2 | passed |
| `node scripts/mutation-gate.mjs --base=origin/main` | 18 of 18 killed |
| `npm run typecheck` (with eslint), typecheck and lint of `import/` and `upgrade/` | passed |
| runtime cycles, type ratchet, mock isolation, public types, build, browser bundle, package, archive | passed |

Not run: the scheduled jobs of `engine.yml`, `npm run test:stress`, the stress, measure and mutate steps of `import/`, the check that the spec pin is reachable, other Node versions than 22.

5,000 generated documents with quotes behind `=` and `:`: source, `format` and `write` of the parsed tree give the same HTML. `smartTypographyTree` agrees on all that hold no escaped quote or dot. The imports from HTML, GFM, Markdown, Djot and BBCode give the same HTML from the tree and from the source, and the upgrade tool passes its HTML check on every fifth document.

## Existing expectations that changed

- `quote-behind-colon-8728`: `b="{%n%},` opens now (C2-I-104, `=` before a comma).
- `writer-gates-5366`: `x<\=":n[` is written `x\<=":n\[`. The quote opens now, so it falls under the rule of the neighboring group (C2-W-088). A new row with a space keeps what the old row tested.
- `deep-snippets-8359`, `snippet-renderer-content-8359`: 512 and 450 nested calls end at 256 (C2-X-092). A row that finishes at depth 255 was added.
- `extension-renderer-profile`: the self-returning renderer is called 256 times instead of once (C2-X-092).
- `render-diff-raw-rollback-6724` and one case of `snippet-renderer-content-8359` used a self-returning renderer only to make a call fail. They use a broken node now; the expected output is the same.
- `directory-import`: `intro-2` becomes `Intro-3`, as the ticket says.
- `gfm-heading-anchors-8811`, `reference-fragments`, `heading-fragment-case-7024`: steps 2 to 4 of the new order. `#foo` with `# Foo` and `# FOO` becomes `#Foo`, and `#fn1` with `# Fn1` becomes `#Fn1` although a footnote has the id `fn1`.
- `shared-import-fixtures`: four pinned GFM cases contradict the new order and are corrected in the test until the pin moves: `ticket-carve-8811-own-id`, `test-gfm-581639aa77`, `test-gfm-b965d7c558`, `test-gfm-87b18e89ef`. The spec repository has to change them too.

## Output of the spec repository before and after

1,322 `.crv` and `.md` files of `markup-carve/carve` main: HTML with reports, `format`, `write` with reports, lint, GFM and Markdown import, and upgrade (files below 20,000 characters). 9,189 outputs, no difference. The folder import of `docs/` with `gfm` and with `markdown`: no difference.

## Time, 128 KB, median in ms, two runs each

| Input | Function | Base | Now |
|---|---|---|---|
| ordinary text | render | 11.9 / 12.5 | 11.4 / 11.8 |
| ordinary text | format | 49.7 / 52.1 | 46.4 / 53.5 |
| ordinary text | write | 50.7 / 53.3 | 49.8 / 55.3 |
| the quote line repeated | render | 9.9 / 9.6 | 9.4 / 9.7 |
| the quote line repeated | format | 45.3 / 43.7 | 46.6 / 44.2 |
| the quote line repeated | write | 62.9 / 61.2 | 66.4 / 61.2 |
| ordinary GFM | import | 284 / 277 | 287 / 273 |
| `# X` with two links repeated | import | 997 / 942 | 1032 / 1017 |

Ordinary text shows no difference beyond the noise. The import of a document that consists of headings and fragment links takes about 4 to 8 percent longer in these runs. The commands of point 1 were not timed; without an include or a report flag they do one size check more per file.

## Points that did not match the task, and decisions to check

- **A rule beyond C2-X-092.** A renderer that returns its node twice would make 2^256 calls under the clause alone, while the base stopped it at once. So a node that reached the limit inside its own call is not called again until that call ends: 256 calls in total. The clause does not mention this. Please confirm it, or add it to the clause for all engines.
- **Documents can reach the limit.** The ticket says that only host code can. A document whose snippets nest more than 256 extension nodes reaches it too, and then shows a fallback where it rendered fully before.
- **Authored ids.** Step 1 names ids in raw HTML. Ids from `preserveHeadingIds` are treated the same way, since the host states them as the anchors of the published page.
- An id in raw HTML counts only where the rendered page has it, for one file now as for a folder before.
- The `chars_apply_after` field comes from the spec diff. When the pin contains it, the entry in `smart-punctuation-ahead.json` has to go; the generator then stops with a message.
- The four other paths of carve#9003 stay as they are, as ruled.

## Still open

- A renderer that returns two fresh copies of its node still doubles its calls at every level, on the base and now: both were stopped after 2 million calls. The count of nested calls cannot end that in useful time. It needs a limit on the total number of calls, which the spec does not have.
- The four import fixtures above need new expectations in the spec repository.

## Changelog lines

- A report flag that names a file an include reads is refused with the category `usage`, and the file stays.
- A straight quote behind `=` opens before punctuation, as in `path="./data"` and `ext=".crv"`.
- At most 256 extension renderer calls nest. The node behind the limit renders its fallback and `extension-renderer-failed` is reported.
- `carve import --from gfm --directory` resolves GitHub anchors such as `#intro-1`. In both GFM imports the meaning of a link on GitHub wins over an equal generated id.

DONE
