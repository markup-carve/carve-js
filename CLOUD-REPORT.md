# Report: lint and fix, carve-js

## Read this first

The issues 8926, 8929 and 8986 of the repository carve could not be read. github.com and api.github.com answer 403 for
that repository in this session (`GitHub access to this repository is not enabled for this session`). Cloning over https
works. Only 7052 of carve-js could be read, with its comment.

| Issue | State | Based on |
|---|---|---|
| 7052 | fixed | the text of the issue |
| 8929 | fixed | C2-T-049 and the output of carve-php main; compare with "Expected" |
| 8986 | fixed for the case found | the title, C2-B-030 and C2-W-139; compare with "Expected" |
| 8926 | not fixed | the spec and an existing test disagree, see below |

## What changed

### 7052: references to a heading id that holds a snippet value

- `lint` read ids and heading texts from the tree before the snippet expansion. Where a heading holds a snippet use and
  the document has a reference to look up, it now reads them from the expanded tree (`lint/expanded-headings.ts`,
  `expandForLint` in `src/api.ts`).
- All three parts of the issue are covered: wrong findings, missed findings and reference links to the heading text.
- 18085 generated documents: the four reference rules report the same as for the document with the value typed in.

### 8929: one plus bullet that cannot be fixed

- `djot-plus-bullet` no longer withholds every bullet when one is left. The other rules are fixed first, then the bullets.
- 5000 generated documents: the output equals carve-php main in all of them, 651 get more bullet fixes than before, none
  gets fewer fixes, and a second fix changes nothing.

### 8986: `uneven-list-indent` on aligned markers

- C2-B-030 leaves a marker to `ordered-marker-right-aligned` where it "ends where the list's markers end". The data rows of
  both rules compared the column of the text. So ` 9.  a` above `10. b` was reported as uneven.
- Both rows now compare the end of the marker. C2-W-139 calls such a data row a defect: the catalog row and the clauses
  decide. The rows stand in `data/lint-model-ahead.json`, so carve needs the same change in `data/lint-model.json`.
- The other direction changes too: `  9. a` above `10.  b` was reported as right-aligned and is uneven now.
- carve-php main has the same data rows and gave the old results.

## Changelog lines

- Lint: references to a heading whose text holds a snippet value are checked against the id that the render writes.
- Fix: a `+` bullet that cannot be rewritten no longer keeps the other `+` bullets of the document from being rewritten.
- Lint: ordered markers that end at one column are reported as right-aligned, not as an uneven indent, with any number of
  spaces behind them.

## Tests

Each new test failed before its fix.

| Command | Result |
|---|---|
| `npx vitest run test/lint-snippet-heading-ids-7052.test.ts` | 14 passed |
| `npx vitest run test/fix-plus-unfixable-8929.test.ts` | 10 passed |
| `npx vitest run test/lint-right-aligned-8986.test.ts` | 12 passed |
| `npx vitest run` on 172 files of `test/` (lint, fix, snippet, api, generated and others), final code | 9392 passed, 8 skipped |
| `npm run test:lint` | 966 passed |
| `npm run test:cli`, on a fresh build | 222 passed, 2 skipped |
| `npm run typecheck` (tsc and eslint) | passed |
| `tsx scripts/check-type-ratchet.ts`, final code | passed |
| `scripts/check-runtime-cycles.mjs`, `scripts/check-mock-isolation.mjs` | passed |

- `test:lint`, `test:cli`, the full typecheck and the two script checks ran before a last edit of four lines in
  `lint/expanded-headings.ts` that removes a type assertion. After it, tsc, eslint on that file, the ratchet and the 172
  files ran again.
- The full `npx vitest run` did not finish within the limit of 10 minutes. It had shown no failure when it was stopped.
- An earlier `test:cli` run had 3 failing files, because `npm run typecheck` reinstalled `import/node_modules` at the same
  time. Alone it passes.
- No existing test, fixture or snapshot was changed.

## Repro

```
$ carve lint a.crv        # the input of 7052
a.crv:3:11: warning snippet-in-heading-id The id of this heading comes from text with the snippet "$name", so it changes when the snippet does. Put an id line such as {#my-id} above the heading.

$ carve fix --rules '{"djot-plus-bullet":"on"}' b.crv        # text / + a / (blank) / + b
b.crv: fixed djot-plus-bullet 1
text
+ a

- b
b.crv:2:1: warning djot-plus-bullet Djot/Markdown `+` bullet is not a Carve bullet, so this line is a paragraph. Write `-` or `*`.

$ carve lint c.crv        # " 9.  a" / "10. b"
c.crv:2:1: warning ordered-marker-right-aligned This marker sits left of its list, so it is a sibling item that moves the list's column. Write the ordered markers left-aligned, as the formatter does.

$ carve fix d.crv        # foo**bar**baz, issue 8926, unchanged from main
d.crv: fixed markdown-strong-double-star 1
foo*bar*baz
```

## Time on 128 KB

Milliseconds, median of 7 (`lint`) and 3 (`fix`). Single runs vary by up to about 30%.

| Input | Command | main | branch |
|---|---|---:|---:|
| prose | lint | 132 | 90 |
| headings with references | lint | 117 | 114 |
| snippets outside headings | lint | 138 | 133 |
| snippets in headings, no reference | lint | 89 | 89 |
| snippets in headings, with references | lint | 106 | 136 |
| ordered lists | lint | 389 | 361 |
| lists | lint | 545 | 534 |
| prose | fix | 118 | 123 |
| plus bullets | fix | 957 | 996 |
| plus bullets, some cannot be fixed | fix | 1093 | 1066 |
| the same with another rule | fix | 2518 | 2574 |
| lists without a plus bullet | fix | 509 | 661 |

- Snippets in headings with references cost about 30% more. That is the one real slowdown: main skipped the expansion and
  gave wrong findings.
- The last row was measured once. No plus bullet and no snippet is in that input, so the changed code does not run in it;
  I read it as noise but did not measure it again.

## Open

1. **8926** (`lint --fix` and a double mark inside a word). On main `foo**bar**baz` becomes `foo*bar*baz`, reported as one
   fix, though the result is still literal text. carve-php main does the same.
   - C2-T-049 keeps a fix "only where the fixed source, parsed again, has the construct of its replacement", so the text
     would stay as written, with its finding.
   - `test/fix-api.test.ts` ("fixes two-star pairs next to letters even when the replacement stays text") expects today's
     output.
   - The braced form `foo{*bar*}baz` would keep the meaning, as `~~` already does with `{~bar~}`, but the message of the
     rule names a single `*`.
   - The text of the issue has to pick one of these, so nothing was changed.
2. **8929**: only `djot-plus-bullet` changed. The other fixable rules still withhold all their edits where one finding is
   left. C2-T-049 reads the same for them, but existing tests expect the present result.
3. **8929**: a document that needs more than ten passes still gets no bullet fix, as existing tests expect.
4. **8986**: cases chosen from C2-B-030: a marker with attributes (`10.{.a} b`) ends behind the delimiter, not behind the
   attributes; the first marker of the list decides where "the list's markers end".
5. **7052**: a reference to a heading of an included file is still reported as broken, with and without a snippet. That is
   the same on main and not part of the issue.

BLOCKED - the issues 8926, 8929 and 8986 cannot be read from this session, so 8926 is not fixed and the fixes of 8929 and 8986 still have to be compared with their Expected sections
