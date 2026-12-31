# Cloud report: copied heading titles of included files

Branch `cloud/b4-js-include`, from `origin/cloud/b1-js-include~1` (`c6dbadcf`), with one commit for both findings and one for this report.

## What changed

**A. A copied title keeps its reference scope.** The engine already had a side table for snippet copies: the include whose
definitions a copy reads (C2-N-092). A copied heading title now goes into the same table, so the second resolution, which
every render with a transform makes anyway (C2-X-055), finds the right definitions. The include resolver is not called again and
nothing is parsed again. This holds for `carve.toc`, `carve.tocPlacement`, `carve.headingNumbers` and `carve.headingPermalinks`,
with and without their renderers.

**B. An entry on a copied title names the file its range counts in.** Where the position of a node counts in another file than the
one around it, the entry takes `file` and `includedBy` from the include of its heading (C2-N-063, C2-A-142, C2-T-020). No entry is
added or dropped.

| File | Change |
|---|---|
| `src/snippet-marks.ts` | `cloneScoped`, a copy that keeps its scope. A new root returned by a transform keeps the marks for the next one. |
| `src/extensions/navigation/*.ts` | Titles are copied with the include of their heading. |
| `src/extensions/core-fallback.ts` | The core form of an extension node keeps the scope of that node. |
| `src/diagnostics.ts` | The file and include chain of a finding on a copy. |
| `src/resolve.ts` | The scope of a file is built once for inactive content. Without this, many copied titles were quadratic. |

## Changelog lines

- A heading title that a table of contents or a cross-reference copies from an included file resolves its references, abbreviations and snippets in that file.
- A finding on a heading title copied from an included file names that file and the includes around it.

## Tests

`test/include-copied-title.test.ts` is new and has 68 tests. On the base, 66 of them fail. The other two guard behavior that was already right
(one resolver call per include, no second roundtrip carrier). No existing test, fixture or expectation was changed.

| Run | Result |
|---|---|
| Test files on include, snippet, denied, heading, toc, navigation, diagnostics, extension and related names (129 files) | 1,742 passed; the new file grew from 60 to 68 tests after this run and passes |
| `test/extensions`, `test/extension-migration` | 710 passed |
| Rest of the main suite, in two shards | 7,639 and 14,195 passed, 39 skipped; 5 tests failed and 2 files did not load, all for want of the spec checkout |
| Those 6 files again, with a clone of spec 0.2.4 | 5,442 passed, 1 skipped |
| `npm run test:lint` | 966 passed |
| `npm run test:cli` | 222 passed, 2 skipped |
| `tsc` for the root, `extensions` and `proptest` | no errors |
| `eslint` on the changed files | no errors |
| Type ratchet, `check:runtime-cycles`, `check-public-types` | passed |

The `spec` submodule is empty in this container. Four of the five failing tests were also run on the base, where they fail the same way.

The engine paths in the tests are: source text, a parsed tree, a frozen (readonly) tree, host transforms after the extension, the
renderer and the fallback of each extension, and `renderDiff`. Finding B is
tested on source text, a parsed tree and a frozen tree.

A throwaway script (not committed) also compared 18 titles under 5 extensions and 5 option sets, 900 renders, with the same text
in place of the include. The HTML is equal except under `roundtrip`, which writes other carriers for an include by design. Outside
`roundtrip`, the entries differ in one case only, listed under "Still open".

Not run: `test:browser`, `test:package`, `test:perf`, `test:stress`, `test:proptest`, `test:migrate`, and ESLint over the whole repository.

## Time

Milliseconds, minimum / median, base and new alternating in one process. 10 rounds with an include, 28 without.

| Case | Base | New |
|---|---|---|
| toc, 1,000 included headings | 59 / 92 | 92 / 125 |
| toc, 2,000 included headings | 104 / 141 | 161 / 212 |
| toc, 4,000 included headings | 202 / 230 | 326 / 357 |
| toc, 900 headings in 900 includes | 47 / 53 | 70 / 81 |
| toc, 2,000 included headings with a denied image | 105 / 131 | 127 / 159 |
| tocPlacement, 2,000 included headings | 155 / 164 | 195 / 223 |
| headingNumbers with 2,000 cross-references | 141 / 209 | 198 / 228 |
| toc, 2,000 headings, no include | 115 / 130 | 120 / 133 |
| tocPlacement, 2,000 headings, no include | 150 / 165 | 144 / 165 |
| headingNumbers, 2,000 headings, no include | 111 / 118 | 112 / 122 |
| no extension, 2,000 headings, no include | 16 / 17 | 16 / 17 |

Included headings grow in line with their number, but cost about 20 to 60 percent more than before. Part of that is new
work: without an outer definition, the base wrote each copied reference as text. Without an include the output is the same, and the
time differs by no more than two runs of the base differ from each other.

## Repro

`npx tsx repro.mts /path/to/checkout`:

```ts
const { renderWithDiagnostics } = await import(process.argv[2] + '/public/index.ts')
const { headingNumbers, tableOfContents, tocPlacement } = await import(process.argv[2] + '/public/extensions.ts')

const inc = (files: Record<string, string>) => ({ includes: { resolver: ({ path }: { path: string }) =>
  path in files ? { text: files[path]!, id: path } : { error: 'not-found' as const } } })
const line = (html: string) => html.split('\n').find((row) => row.includes('href="#Hi-A"'))!.trim()
const part = inc({ 'part.crv': '= Hi ![A][r]\n\n[r]: /local\n' })
for (const outer of ['[r]: /outer\n\n', '']) {
  console.log('A toc      ', line(renderWithDiagnostics(`${outer}{{ part.crv }}\n`, { ...tableOfContents(), ...part }).html))
  console.log('A placement', line(renderWithDiagnostics(`${outer}::: toc\n:::\n\n{{ part.crv }}\n`, { ...tocPlacement(), ...part }).html))
  console.log('A numbers  ', line(renderWithDiagnostics(`${outer}See </#Hi-A>.\n\n{{ part.crv }}\n`, { ...headingNumbers(), ...part }).html))
}
const show = (source: string, files: Record<string, string>, more = {}) => {
  for (const d of renderWithDiagnostics(source, { ...tableOfContents(), ...inc(files), ...more }).diagnostics)
    if (d.code === 'destination-denied') console.log('B', d.path!.includes('slots') ? 'copy   ' : 'heading', d.file, JSON.stringify(d.range), JSON.stringify(d.includedBy))
}
show('{{ p }}\n', { p: '= Hi ![A](file:pic)\n' }, { urlPolicy: { allow: ['https'] } })
show('{{ p @lines:1-3 }}\n\n{{ p @lines:6-8 }}\n', { p: '= One ![A][x]\n\n[x]: /ok\n\n%% #region b\n= Two ![B][x]\n\n[x]: javascript:second\n%% #endregion b\n' })
```

Base:

```text
A toc       <li><a href="#Hi-A">Hi <img src="/outer" alt="A"></a></li>
A placement <li><a href="#Hi-A">Hi <img src="/outer" alt="A"></a></li>
A numbers   <p>See <a href="#Hi-A">Section 1 - Hi <img src="/outer" alt="A"></a>.</p>
A toc       <li><a href="#Hi-A">Hi ![A][r]</a></li>
A placement <li><a href="#Hi-A">Hi ![A][r]</a></li>
A numbers   <p>See <a href="#Hi-A">Section 1 - Hi ![A][r]</a>.</p>
B copy    undefined {"startOffset":10,"endOffset":18} undefined
B heading p {"startOffset":10,"endOffset":18} [{"range":{"startOffset":0,"endOffset":7}}]
B heading p {"startOffset":58,"endOffset":75} [{"range":{"startOffset":20,"endOffset":38}}]
```

This branch:

```text
A toc       <li><a href="#Hi-A">Hi <img src="/local" alt="A"></a></li>
A placement <li><a href="#Hi-A">Hi <img src="/local" alt="A"></a></li>
A numbers   <p>See <a href="#Hi-A">Section 1 - Hi <img src="/local" alt="A"></a>.</p>
A toc       <li><a href="#Hi-A">Hi <img src="/local" alt="A"></a></li>
A placement <li><a href="#Hi-A">Hi <img src="/local" alt="A"></a></li>
A numbers   <p>See <a href="#Hi-A">Section 1 - Hi <img src="/local" alt="A"></a>.</p>
B copy    p {"startOffset":10,"endOffset":18} [{"range":{"startOffset":0,"endOffset":7}}]
B heading p {"startOffset":10,"endOffset":18} [{"range":{"startOffset":0,"endOffset":7}}]
B copy    p {"startOffset":58,"endOffset":75} [{"range":{"startOffset":20,"endOffset":38}}]
B heading p {"startOffset":58,"endOffset":75} [{"range":{"startOffset":20,"endOffset":38}}]
```

## Points that did not match the task

- "Titles of the including document stay as they are today" has one exception. Where an included file holds the copy (a cross-reference
  or a `toc` directive in it), the copied title of the including document used to read the definitions of the included file. It
  now shows what its heading shows, as "Expected" asks and C2-N-054 decides. **The other engine must do the same.**
- The task does not say what `includedBy` holds for a copy. It is the chain of the heading, since C2-T-020 asks for one with every `file`.
- "Footnote handling": a copied title has no footnote references, as before, so there is nothing to resolve.
- This engine has no separate readonly engine. The frozen tree stands for it.

## Still open

- A denied destination inside a snippet that a title uses: with any document transform, a snippet copy has no position (C2-N-092), so
  its entries can have no range. In an included file neither the entry of the heading nor that of the copy has one, and the copy
  names no file. The base does the same. With a direct destination the range is also missing without an include.
- `carve.index` copies a term out of its file in the same way as a title. That is from reading the code; it was not tested or changed.

DONE
