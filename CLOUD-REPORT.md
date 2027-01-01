# renderDiff marks changes in included files

Base: `js-batch-0102` (88cc69c). Branch: `cloud/b31-js-9023`.

## What changed

1. `renderDiff: mark changes in the blocks of an expanded include`, with a small follow-up commit that uses the shared helper in the tree keys.
   - The alignment and the pairing read an expanded include as its blocks, at every depth. The helper is the one the renderer has for C2-N-075 (`expandedBlocks`), moved from `html-block-core.ts` to `ast.ts` so the comparison can use it too.
   - The test for equal trees compares the blocks of each include as well, but only where the profile admits an include (C2-N-077).
   - The code that cut an include into its headings, its notes directive and the rest is gone. Every included block is now a block of its own.
   - Under `roundtrip` a run of included definitions is still written as one template, as `render` does.
   - Definitions no longer count when an item looks for its opening line. Only includes bring definitions into an item.
2. `renderDiff: keep an unexpanded include on the opening line of its item`. `render` writes `<li>{{ f }}</li>`; the diff wrote `<li>` and a `<p>` on the next line. The ruling makes this shape common, because one side can now be unexpanded.
3. One sentence in `docs/api.md`.

Not changed: spec files, the spec pin, `treesEqual`, `treeKey`, `diffTree`, fingerprints, the writer.

## Changelog lines

- `renderDiff` marks a change inside an included file, also when the including document did not change. Another path to the same blocks has no mark.
- `renderDiff` keeps an include that was not expanded on the opening line of its list item or description, as `render` does.

## Repro

`tree(text)` parses `top`, a blank line and `{{ f.crv }}`, with a resolver that returns `text` for `f.crv`:

    import { parse, renderDiff } from './public/index.ts'
    const tree = (text: string) => parse('top\n\n{{ f.crv }}\n', { includes: { file: 'main.crv', resolver: () => ({ id: 'f.crv', text }) } })
    console.log(renderDiff(tree('old text\n'), tree('new text\n')))

Saved as `ticket.mts` in the repository root and run with `npx tsx ticket.mts`.

Base:

    <p>top</p>
    <p>new text</p>

Now:

    <p>top</p>
    <p><del class="carve-diff">old</del><ins class="carve-diff">new</ins> text</p>

## The ticket and the ruling, on the base and now

| Case | Base | Now |
| --- | --- | --- |
| Ticket example, `full` and `article` | no mark | marked in the paragraph |
| Including document changes too | old paragraph deleted, new one inserted | both paragraphs marked inside |
| 1. List item, quote, description, include in an include | no mark | marked inside |
| 1. Footnote | no mark | section deleted and inserted whole, as for any changed note |
| 1. Div | no mark | div deleted and inserted whole, as for any changed div |
| 2. Equal trees | change in the file not seen | seen |
| 3. `comment`, `minimal` | directive, no mark | the same: did not reproduce, nothing to fix |
| 3. Snippet definition in the file, use elsewhere, `comment` and `minimal` | use marked | the same: did not reproduce |
| 4. One side expanded | no mark | directive deleted, blocks inserted, and the other way round |
| 4. Empty expansion | no mark | adds no block; the text or directive on the other side is marked |
| 5. Another path, same blocks | paragraph deleted and inserted | exactly `render(after)` |
| 6. `file` | not compared | not compared |

## Tests

- New `test/render-diff-included-changes.test.ts`: 20 tests. 16 of the first 19 fail on the base; the other three guard what was right already. The 20th fails without the second commit.
- `test/render-diff-deep-chain.test.ts`: the hashes of three shapes changed. The rule is C2-N-075 with point 1 of the ruling: each level of the chain is now marked inside, where the include was replaced whole. Checked in two ways: the same hashes come out with the deferred bodies switched off, and at depth 20 (and 40 for quotes) the output is that of the base for the same tree with the includes replaced by their blocks.
- No other expectation changed.

Run in the container, all green unless noted:

| Check | Result |
| --- | --- |
| `vitest run` (whole suite) | 24409 passed, 40 skipped |
| `test:cli` | 256 passed, 2 skipped |
| `test:lint` | 973 passed |
| `test:migrate` | 99 passed |
| `check:extension-migration` | 510 passed |
| `check:migration-matrix` | 16 passed |
| `test:proptest`, `test:package`, `build`, `test:browser` | passed |
| the three `tsc` projects, `lint`, `check-public-types`, `check:type-ratchet`, `check:runtime-cycles`, mock isolation, action version, spec pin ancestry | passed |
| mutation gate, against `origin/js-batch-0102` and not `origin/main` | 18 of 18 killed |
| `test:streaming -- --shard=1/2` | not finished: stopped at 560 s after 800 sources, no failure up to there |

Not run: streaming shard 2, `test:archive`, the full engine gates of `engine.yml`. The whole suite ran before the sentence in `docs/api.md`; `test/public-api.test.ts`, which reads that file, ran again after it.

## Generated pairs

Options mixed per pair: none, `roundtrip`, `article`, `comment`, `minimal`, `sections: false`, `rawHtml`, an extension with a document transform. About a third of the trees were decoded from JSON.

- 5,000 pairs without includes: byte for byte the output of the base.
- 7,000 pairs with includes, on the final code:
  - The after side equals `render(after)` in all of them, apart from layout whitespace. The base fails in 49. Elements that hold only deleted content, such as the `<li>` of a deleted item, and the `value` the diff adds to an ordered item were left out of the comparison.
  - A tree against itself and against a copy gives exactly `render(after)`.
  - No mark of the base was lost where the render changed. The base leaves 1,694 visible changes unmarked. Now 5 are unmarked, all under `roundtrip` and also unmarked on the base. Those looked at are removed definitions, whose template has no deleted form.
- Against the base on the same trees with the includes replaced by their blocks (3,700 of the pairs): before the second commit a run of 3,600 pairs had no difference in the 1,857 that compare. After it some differ, which is expected, since the base lacks that fix. I did not check each of those one by one.
- All 1,322 `.crv` and `.md` files of the spec repository: HTML, `roundtrip` HTML, formatted source, parse reports, lint reports, a diff with an edit and a diff with itself. No difference.

## Time (median of 18 runs, base then now)

| Input | Base | Now |
| --- | --- | --- |
| 128 KB without includes, edits | 443.6 ms | 431.9 ms |
| 64 KB without includes, edits | 218.1 ms | 212.9 ms |
| 128 KB without includes, equal | 157.1 ms | 158.7 ms |
| 200 includes, every file changed | 14.5 ms | 23.0 ms |
| 100 includes, every file changed | 7.4 ms | 9.9 ms |
| 200 includes, equal | 6.2 ms | 6.1 ms |
| 3 chains of 16 nested includes, all changed | 1.3 ms | 2.9 ms |
| 3 chains of 8 nested includes, all changed | 0.6 ms | 1.2 ms |
| 128 KB with one include, only the file changed | 108.2 ms | 253.8 ms |

Documents with changed includes cost more because they are now compared; the last row took the shortcut for equal trees before. The time doubles with the size.

Calls of the resolver: 400 for two parses of 200 includes, before and after. `renderDiff` itself asks 0 times.

## Points that did not match the task

- 50 nested includes are not possible: the parser and the tree check stop at 16. Measured with three chains of 16 instead.
- The equality test is stricter than the letter of point 2. Two trees take the shortcut only when they are equal under C2-A-161 and their includes hold the same blocks. Where only the flat lists of blocks are equal, the blocks are compared one by one. This matters in one case: `[x][k]` with `[k]: /u` in the included file, changed to `[k]: /u` in the main file. The flat blocks are equal, but the text becomes a link. The base marks that, and it is still marked. By the letter it would have no mark. The spec text should settle this for all engines.

## Open

- An edit of an unused definition in a file that is included inside a div or an admonition deletes and inserts that whole block, though nothing visible changed. The base does the same for a changed comment in a div, and C2-H-220 decides it, so I left it.
- A quote that holds only such definitions can lose the blank line inside `<blockquote>` when an unused definition changed. That is layout whitespace, and the base does the same for a quote of comments.
- C2-H-219, C2-H-220 and their DR cases still need the new text in the spec.

DONE
