# Small open points of the engine

Branch `cloud/b14-js-points`, based on `origin/main` (2f45994). The clauses were read at the pinned spec commit b95d5dd (0.2.4) and on spec main (1699cd0).

| Point | Result | Commit |
| --- | --- | --- |
| 1. Header count of a list table | No unlimited cost on the base. The old limit wrote wrong cells: fixed | f218e9b |
| 2. Absolute note link on HTML import | Reproduced, fixed | ba41784 |
| 3. `path` null or "" | Not reproduced, nothing changed | none |
| 4. ES2023 methods | `Array.prototype.with` not reproduced. Two ES2024 string methods found and replaced | 2f241ba |
| 5. Extension declaration | Reproduced. C2-W-167 asks for the report: fixed | 42aa4ed, c8ba14a |
| 6. `migrate-ast` on deep trees | Reproduced, fixed | 1c8c236 |
| 7. `renderDiff` of include chains | Reproduced. Fixed for the default profile, half fixed for the others | 1ad931b |

Two commits follow up on others:

- 2b726d1 brings the counts of the type ratchet back to those of the base (points 6 and 7).
- c8ba14a changes one expectation of an existing test (point 5, see below).

## Please look at this first

**One existing expectation changed.** `cli/test/from-ast-required-extension.test.ts` formatted a tree that declares `carve.wiki` with `required: true` and expected the source and status 0. C2-W-167 says that a declaration is given back if parsing the written source with the `extensions` of the call "gives an equal declaration". A parse always gives `required: false`, so the flag is lost. `carve fmt --from-ast` now answers `field-unspellable at /extensions` and status 1. The old expectation stays as a test with `required: false`. If `required` is not meant to count, the clause has to say so, and commits 42aa4ed and c8ba14a need a change.

## What changed

1. **List table.** The count was cut at 10,000, so `header-cols=11000` wrote 10,000 header cells and 1,000 data cells. It now uses the count of a pipe table, `countValue`, with its cap of 10^9. The count itself is cheap before and after: 400 and 100,000 digits took 26 to 83 ms and 1 to 2 MB. An empty value still has no effect (C2-X-078), unlike in a pipe table (C2-B-210).
2. **HTML import.** With an absolute `<base href>`, a note link to the address of the page reads as its fragment. Without a base, with a relative base, and for another page or query, nothing changes.
4. **Host methods.** `isWellFormed` and `toWellFormed` in `src/unicode.ts` and `src/expand.ts` are replaced by a regular expression. A check of the public entries against the ES2022 library found no other later method.
5. **Writer.** A declaration whose version, `required` or ordered `slots` differ from what a parse gives is one `field-unspellable` at `/extensions`, when the call registers that extension. Without it, the source form is no loss, as the clause says.
6. **Migration.** The walks over the tree no longer recurse, and the command line writes the envelope with the writer for deep trees. A tree that is too deep for the engine gives a `CarveTreeError` (`too-deep`), no stack overflow.
7. **`renderDiff`.** Each level of nesting rendered its whole content again only to get its own tags, and indented the finished content again. Both now happen once.

## Points of the task that did not match

- **Point 1:** the count had a limit, of 10,000.
- **Point 3:** no function gives `path: null`. Checked with 4,399 inputs and 9,211 trees of the spec cases in 38,655 export calls, and with imports. A loss of the whole document has `""` everywhere (C2-L-010, C2-W-157). Some importer entries about the input have no `path` at all, which C2-A-173 and C2-T-020 allow.
- **Point 4:** the `.with` in `src/write-table-repair.ts` is `RowLines.with`, a method of this repository.
- **Point 5:** a declaration has no field `ordered`. `slots` is an ordered list (C2-A-017). A `version` or `slots` that contradicts the nodes of the tree is refused before the writer runs.
- **Point 7:** the long time needs a change on every level. With one or two changes the base took about 50 ms.

## Still open

- **Point 7, other profiles:** with `profile: "article"` the chain takes 5.9 s (base: 11.6 s). Under a restricting profile, each pair of blocks is rendered whole on each level to see whether the profile writes both the same (C2-H-219). Avoiding that needs a comparison that reuses the results of the inner levels. That is a larger change, so it stays open.
- **Point 2, question on C2-M-062:** read literally, the key is the fragment without its prefix also where the page has no known base, which gives `1` and not the whole address. The task asks for no change there, so there is none.
- **Point 5, question on C2-W-167:** an extension node that is written only as its fallback loses its declaration too. The loss is reported at the node and not at `/extensions`, as before.

## Repro

Save as `rep.mts` and run `npx tsx rep.mts <absolute path of a checkout>`:

```ts
const R = process.argv[2]!; const c: any = await import(R + '/src/index.ts'), e: any = await import(R + '/public/extensions.ts'), i: any = await import(R + '/public/formats.ts'), m: any = await import(R + '/migrate/index.ts')
const ix: any = await import(R + '/extensions/index.ts'), x = { extensions: [ix.listTableExtension], renderers: { 'carve.listTable': ix.listTableRenderer } }
const src = '{header-cols=11000}\n::: list-table\n- - a\n' + '  - b\n'.repeat(10999) + ':::\n', h = c.render(src, x)
console.log('1 th', h.split('<th').length - 1, 'td', h.split('<td').length - 1)
const sec = '<section role="doc-endnotes" class="footnotes"><ol><li id="fn1"><p>Note.<a href="#fnref1" role="doc-backlink">b</a></p></li></ol></section>'
for (const base of ['<head><base href="https://example.org/page"></head>', '']) for (const href of ['#fn1', 'https://example.org/page#fn1']) console.log('2', base ? 'base' : 'none', href, '=>', (JSON.stringify(i.importDocument(`<html>${base}<body><p>A<a id="fnref1" href="${href}" role="doc-noteref"><sup>1</sup></a></p>${sec}</body></html>`, { from: 'html' })).match(/"(key|label|href|noteKey)":"[^"]*"/g))?.join(' '))
const tb = e.tabs(), o = { extensions: tb.extensions ?? [tb] }, t = c.parse('::: tabs\n:::: tab "A"\na\n::::\n:::\n', o)
for (const f of [{}, { required: true }, { slots: ['other'] }, { version: '9' }]) { let r; try { r = JSON.stringify(c.writeWithDiagnostics({ ...t, extensions: t.extensions.map((d: any, n: number) => n ? d : { ...d, ...f }) }, o).diagnostics.map((d: any) => d.code + ' ' + d.path)) } catch (q: any) { r = q.message } console.log('5', JSON.stringify(f), r) }
let d: any = { type: 'paragraph', children: [{ type: 'text', value: 'x' }] }; for (let k = 0; k < 198; k++) d = { type: 'block_quote', children: [d] }
let data: any = 1; for (let k = 0; k < 8000; k++) data = { a: data }
const doc = { type: 'document', astVersion: '2.0', extensions: [{ name: 'org.x', version: '1', required: false, slots: [] }], data: { 'org.x': data }, children: [d] }
for (const v of [doc, { astVersion: '2.0', document: doc }]) { let r; try { const z = m.migrateTree(v); r = 'ok, keys ' + Object.keys(z) } catch (q: any) { r = q.constructor.name + ': ' + q.message } console.log('6', 'document' in v ? 'envelope' : 'bare', r) }
const T = (k: string) => Array.from({ length: 17 }, (_, n) => `${'1. '.repeat(66)}lead${n}${k}\n\n${'   '.repeat(66)}${n < 16 ? `{{ l${n + 1}.crv }}` : 'END'}\n`)
const P = (k: string) => { const f = T(k); return c.parse(f[0], { includes: { file: 'main.crv', resolver: ({ path }: any) => ({ id: path, text: f[Number(path.slice(1, -4))] }) } }) }
const a = P(''), b = P(' edited')
for (const opt of [undefined, { profile: 'article' }]) { const s = performance.now(), r = c.renderDiff(a, b, opt); const { createHash } = await import('node:crypto'); console.log('7', JSON.stringify(opt), (performance.now() - s).toFixed(0), 'ms', r.length, 'chars', createHash('sha256').update(r).digest('hex').slice(0, 16)) }
```

Output. The number in front is the point. The times are of one run.

```text
### base: origin/main 2f45994
1 th 10000 td 1000
2 base #fn1 => "key":"1" "key":"1"
2 base https://example.org/page#fn1 => "key":"https://example.org/page#fn1" "key":"1"
2 none #fn1 => "key":"1" "key":"1"
2 none https://example.org/page#fn1 => "key":"https://example.org/page#fn1" "key":"1"
5 {} []
5 {"required":true} []
5 {"slots":["other"]} /children/0/slots/tabs/0/slots/title: slot absent from extension declaration
5 {"version":"9"} /children/0/slots/tabs/0/version: version differs from declaration
6 bare RangeError: Maximum call stack size exceeded
6 envelope RangeError: Maximum call stack size exceeded
7 undefined 6224 ms 20173845 chars 8301d307cbdd49bd
7 {"profile":"article"} 11602 ms 20173845 chars 8301d307cbdd49bd
### this branch
1 th 11000 td 0
2 base #fn1 => "key":"1" "key":"1"
2 base https://example.org/page#fn1 => "key":"1" "key":"1"
2 none #fn1 => "key":"1" "key":"1"
2 none https://example.org/page#fn1 => "key":"https://example.org/page#fn1" "key":"1"
5 {} []
5 {"required":true} ["field-unspellable /extensions"]
5 {"slots":["other"]} /children/0/slots/tabs/0/slots/title: slot absent from extension declaration
5 {"version":"9"} /children/0/slots/tabs/0/version: version differs from declaration
6 bare ok, keys tree,layout,diagnostics
6 envelope ok, keys tree,envelope,layout,diagnostics
7 undefined 238 ms 20173845 chars 8301d307cbdd49bd
7 {"profile":"article"} 5878 ms 20173845 chars 8301d307cbdd49bd
```

The hash is of the HTML of point 7: the same before and after.

## Tests

New tests, each run on the base too:

| File | Now | Failed before the fix |
| --- | --- | --- |
| `test/extension-migration/list-table-6858.test.ts` | 6 pass | 1 |
| `import/test/html-note-base-url.test.ts` | 9 pass | 5 |
| `test/host-methods.test.ts`, `test/writer-extension-list-8935.test.ts` | 15 pass | 2 |
| `migrate/deep.test.mts` | 6 pass | 6 |
| `cli/test/cli.test.ts`, the `migrate-ast` tests | 3 pass | 1 |
| `test/render-diff-deep-chain.test.ts` | 7 pass | 3 (the other 4 pin the output of the base) |

Whole suites and checks, all green:

- `npm run build`, `npm run typecheck` (with lint), `check-public-types`, `check:runtime-cycles`, `check:type-ratchet`, `check-mock-isolation`, `check-action-version`
- vitest in three shards: 5,221, 7,449 and 11,539 passed; 40 skipped
- `test:cli` in two shards: 126 and 128 passed, 2 skipped, and 1 failed. That one is the expectation above. After the change I ran its file alone (5 pass), not the whole suite again
- `test:lint` 973, `test:migrate` 97, `check:extension-migration`, `check:migration-matrix` 16
- import: typecheck, lint, 3,794 and 9 tests, stress, `measure --sample`, `mutate --sample`
- upgrade: typecheck, lint, 4,237 passed, 2 skipped
- `test:browser`, `test:package`, `test:archive`, `test:perf` (312, 3 and 1 passed)
- `test:streaming`, both shards: 45,898 and 45,432 plans
- mutation gate against `origin/main`: 18 of 18 killed
- the engine gates in smoke mode: conformance, the three enumerations, both stress gates, fuzz-tree, benchmark, both writer gates, proptest, AST schema cross-check
- spec pin and ledger checks

`typecheck` ran before the last two commits. After them I ran the type check again, and lint on the files they touch.

Not run: the engine gates in full mode, coverage, and Node versions other than 22.24.

## Comparison with the base

- All 1,322 `.crv` and `.md` files of the spec repository, 19,802 outputs: HTML, formatted source, reports, written trees, diffs in both directions, six extensions, and imports from Markdown, GFM and HTML. **No difference.**
- `renderDiff`: 7,308 diffs of the spec cases, and nine kinds of include chains with three files under six option sets. No difference.
- `migrateTree`: 9,988 trees in 59,928 runs. No difference.

Median time of 10 runs on 128 KB, before and after:

| Function and input | Before | After |
| --- | --- | --- |
| render with list tables, ordinary document | 8.6 ms | 9.2 ms |
| render, list table repeated | 363.0 ms | 375.7 ms |
| HTML import, ordinary document | 40.7 ms | 39.9 ms |
| HTML import, 700 absolute note links | 43.7 ms | 43.4 ms |
| parse, ordinary document | 4.8 ms | 4.5 ms |
| write, ordinary document | 18.8 ms | 19.6 ms |
| write, tabs repeated | 1,194.4 ms | 1,211.9 ms |
| `migrateTree`, short blocks repeated | 136.5 ms | 143.3 ms |
| `renderDiff`, ordinary document | 37.9 ms | 37.3 ms |
| `renderDiff`, nested quotes repeated | 171.5 ms | 101.7 ms |
| `renderDiff`, two equal documents | 10.8 ms | 10.8 ms |

The ordinary document is the first 128 KB of the changelog of the spec. It holds no list table. Differences of up to 7 percent are within the noise of this container, as far as these runs can tell.

## Changelog lines

- List tables: `header-rows` and `header-cols` above 10,000 count every row and column, with the cap of a pipe table.
- HTML import: a footnote link that spells the address of its own page reads like its fragment when `<base>` names that page.
- The engine no longer needs the ES2024 methods `isWellFormed` and `toWellFormed`.
- Writer: an extension declaration that the written source gives back with another version, `required` flag or slots is reported as `field-unspellable` at `/extensions`.
- `migrate-ast` and `migrateTree` take trees as deep as the engine itself reads, with and without an envelope.
- `renderDiff` renders and indents nested quotes and lists once, so chains of deeply nested includes take milliseconds and not seconds.

DONE
