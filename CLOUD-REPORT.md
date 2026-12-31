# Cloud report: b7-js-writer

Base: `main` of carve-js at `076149d0`. The spec was read at the pinned `b95d5dd1` and on `main` of carve.

## What changed

### 8982: a line `:::` of a line block loses its escape behind another loss

`src/write-check-cr-lines.ts`, `withoutBlankParagraphs`. A paragraph of soft breaks alone is written as blank lines and takes no block of the parse. Its removal from the comparison was skipped when the parse had at least as many blocks as the tree. A colon run that closes a line block early gives exactly that count, so the paragraph was compared with the line block and the comparison stopped (C2-W-088: it goes on behind a difference). Such a paragraph is now left out in that case too. The same applies to a paragraph of one CR where it meets a block that is no paragraph; that input lost the escape in the same silent way.

Changelog line: `Writer: a line of colons in a line block keeps its escape behind a paragraph that is lost as blank lines.`

### 8935: report the extension list of a supplied document

`src/write-text-losses.ts` (`declarationLosses`), called once per write in `src/write.ts`. One `field-unspellable` at `/extensions`, in front of the other entries, when the list holds a declaration that nothing in the tree uses (C2-W-117).

No report for:
- a declaration that an extension node of the tree uses. A parse with the same options gives it again, or the node has its own report (cases CC-8639, CC-8567, C2-X-023). This settles the point about parsed trees.
- a declaration whose name a `data` field uses (cases CC-8780 and CC-8782, see below).
- `carve.source`, `carve.style` and `carve.annotation` (C2-A-193, cases CC-499 and CC-3438).

`src/source-patch.ts` writes one block with the list of the whole document, so it ignores this entry. Otherwise a declaration used in another block would stop the patch.

Changelog line: `Writer: report field-unspellable at /extensions where a supplied document declares an extension that nothing in the tree uses.`

## Tests

New:
- `test/writer-line-block-behind-break-8982.test.ts`: 5 tests. The first version had 3, and all 3 failed on the base. The other 2 were added later and were not run on the base as tests; a script showed the lost escape there for the CR paragraph and for a line block behind another one.
- `test/writer-extension-list-8935.test.ts`: 7 tests. 3 of them failed on the base; the other 4 guard cases without a report.

Runs on the final code, all with exit code 0:

| Command | Result |
| --- | --- |
| `npx vitest run` | 981 files passed, 1 skipped; 23803 tests passed, 40 skipped |
| `npm run test:lint` | 54 files, 967 tests passed |
| `npm run test:cli` | 26 files passed, 1 skipped; 223 tests passed, 2 skipped |
| `npm test` in `import` | 3735 and 9 tests passed |
| `npx tsc -p tsconfig.json` | no errors |
| `eslint --max-warnings=0` on the changed files | no findings |
| `scripts/check-type-ratchet.ts` | unknown 899, assertions 793, nonNull 2230 (baseline 899, 793, 2231) |
| `npm run build` | passed |

The skips were there before; none was added.

12 existing test files changed in their input, not in their expectations. Their helpers declared an extension on every tree, also where the tree did not use it, which is the loss that is reported now. They declare it only where it is used, through `usedExtensions` in `test/support/tree.ts`. About 200 tests failed without that.

Comparison with the base on about 15500 random trees (block containers, line blocks, blank paragraphs): 149 results differ, and in none does the new source read back further from the tree than the old one. In a few trees that lose the same or nothing more, the bytes or the entries differ. Most of these entries name each child of a paragraph with an empty text and a soft break, as the writer already does elsewhere.

## Time

`writeWithDiagnostics`, two alternating runs each on one machine, median in ms:

| Input | Base | Now |
| --- | --- | --- |
| 119 KB prose with an unused declaration | 32, 27 | 33, 31 |
| 119 KB prose | 27, 25 | 31, 22 |
| 136 KB quotes with the shape of 8982 | 1438, 1322 | 1153, 1014 |
| 132 KB parsed tree with 400 tab groups, extension registered | 309, 286 | 318, 294 |

The differences outside the third row are within the noise: the fastest runs are 20 to 22, 20 to 21 and 234 to 214 ms.

## Repro

`npx tsx` on a script that calls `writeWithDiagnostics` of `src/index.ts` with the tree of each issue and prints the source and the code and path of each entry.

8982, base:

```
">\n>\n> ::: |\n> a\n> :::\n> b\n> \\:::\n"   structure-unspellable /children/0/children/0/children/0
```

8982, now:

```
">\n>\n> ::: |\n> a\n> \\:::\n> b\n> :::\n"   structure-unspellable /children/0/children/0/children/0
```

8935, base: `"hi\n"` without an entry. Now:

```
"hi\n"   field-unspellable /extensions
```

8935 with `"data": {"org.example.notes": {"a": 1}}`, base and now:

```
"hi\n"   field-unspellable /data/org.example.notes
```

## Points of the task that did not match

- 8935 expects the entry whenever the list is not empty. The pinned cases CC-8780 and CC-8782 have `diagnosticsComplete: true`, declare `x.y`, use it in `data` and expect the `data` entry alone. The issue text says of the same shape that "still nothing" is reported for the list. The fixtures were followed, since they may not change here. If the list is to be reported there too, those two cases have to change in the spec first, and then `usedNames` drops its `data` line.
- An unused declaration is reported whether or not other declarations of the list are used, still as one entry.

## Still open

- A declaration with `required: true` that a node uses reads back as optional. It is not reported: `cli/test/from-ast-required-extension.test.ts` expects such a tree to be written without a loss, and the spec has no case for it.
- The same holds for the order and the `slots` of used declarations, which are not compared.
- Example 8935 in the spec, and carve-php and carve-rs, are not part of this branch.
- Not run: `test:stress`, `test:proptest`, `test:perf`, `test:browser`, `test:package` and the writer gates.

DONE
