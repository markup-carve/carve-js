# Cloud report: include fixes, import labels, release notes check

Branch `cloud/b1-js-include`, from `main` at `b4a577c`.

**The texts of carve issues 8925 and 8931 could not be read.** The session's proxy answers 403 for the issue pages and
the API of `markup-carve/carve`. Cloning that repository works, but a clone holds no issues. Both fixes follow the titles in the task
and the clauses of spec 0.2.4 named below. They were not compared with the "Expected" sections or the comments, so do that
before the merge. Issues 7006 and 7076 of carve-js were readable and have no comments.

## What changed

| Issue | Change | Clauses |
|---|---|---|
| carve 8925 | `headingNumbers`, `tableOfContents` and `tocPlacement` count the top-level headings of an expanded include, at any include depth, as if the text stood in place. | C2-X-077, C2-N-075 |
| carve 8931 | `destination-denied` in an included file has the range of the destination in that file, not of the whole link. Covers links, images, autolinks, references, URL list attributes and snippet copies. | C2-W-138, C2-N-063 |
| carve-js 7006 | The `/import` entry refuses `labels` for BBCode with `unread-option`. `include-heading-clamp` names the heading text as written, also with `$&`, `$$` or `${level}` in it. | C2-T-005, C2-N-048 |
| carve-js 7076 | New job `release-notes` in `release.yml` runs `tools/run-release-notes-gate.sh`. The `tag` job, which waits for the approval, needs it. The check in the publish job stays. | none |

All three bugs of the engine were reproduced on the base first.

## Changelog lines

- Heading numbers and tables of contents include the top-level headings of an included file (markup-carve/carve#8925).
- A denied destination in an included file is reported at the destination, not at the whole link (markup-carve/carve#8931).
- The `/import` entry refuses `labels` for BBCode, and the warning about a clamped heading level names a heading with `$&` as written (#7006).
- The release workflow checks the release notes before the release is approved (#7076).

## Tests

New test files. On the base, 27 of the 31 tests fail.

| File | Tests | Fail on the base |
|---|---|---|
| `test/include-top-level-headings-8925.test.ts` | 7 | 6 |
| `test/include-denied-destination-8931.test.ts` | 17 | 16 |
| `test/import-labels-clamp-message-7006.test.ts` | 7 | 5 |

One existing expectation changed: `test/snippet-finding-paths.test.ts`, "ranges a finding in an included definition in that
file". It pinned the range of the whole link (25 to 42 and 6 to 23). C2-W-138 gives the destination: "the range is that part
and not the node" (29 to 41 and 10 to 22).

| Run | Result |
|---|---|
| Main vitest suite, in three parts | 2,801, 12,795 and 8,188 passed, 40 skipped; the one failure is the expectation above, which passes after the change |
| `npm run test:lint` | 966 passed |
| `npm run test:cli` | 222 passed, 2 skipped |
| `npm test --prefix import` | 3,744 passed |
| `tools/test-release-notes.py`, `tools/test_release_notes_gate.py` | 27 and 10 passed |
| `tsc` for the root, `proptest`, `extensions` and `upgrade/engine-0.1` | no errors |
| `npm run lint` | passed for the whole repository |
| `check-public-types`, `check:runtime-cycles`, type ratchet | passed |

Not run: the release workflow itself (as asked; only its YAML and job order were checked), `test:browser`, `test:package`,
`test:perf`, `test:stress`, `test:proptest`, `test:migrate`. There is no committed test for 7076, because the task allows a
change of the workflow file only.

## Time on 128 KB

Milliseconds, minimum / median of 40 runs, base and new alternating in one process.

| Case | Base | New |
|---|---|---|
| 8931, included file of denied links only | 36.9 / 46.2 | 38.8 / 51.7 |
| 8931, the same links at the top level | 34.6 / 40.0 | 35.1 / 38.8 |
| 8931, included file, one denied link in 100 blocks | 14.3 / 16.7 | 14.6 / 17.0 |
| 8925, `headingNumbers` without include | 81.9 / 92.4 | 82.1 / 97.3 |
| 8925, `tableOfContents` without include | 96.5 / 108.3 | 96.1 / 112.8 |
| 8925, `tocPlacement` without include | 93.9 / 106.6 | 94.0 / 117.2 |
| 8925, `headingNumbers`, all headings included | 60.1 / 82.2 | 93.8 / 120.2 |
| 7006, BBCode import | 61.4 / 69.0 | 60.1 / 71.6 |
| 7006, shift that clamps | 25.0 / 32.0 | 25.4 / 34.6 |

Two rows cost more because they now do work that the base left out. Included headings were not numbered at all; they now
cost about what the same headings cost without an include. A file of nothing but denied links takes about 2 ms more to find each destination.

## Repro

Run from the root of a checkout with `npx tsx repro.mts`:

```ts
import { importDocument } from './public/formats.ts'
import { renderWithDiagnostics } from './public/index.ts'
import { headingNumbers, tableOfContents } from './public/extensions.ts'

const inc = (files: Record<string, string>) => ({ includes: { resolver: ({ path }: { path: string }) =>
  path in files ? { text: files[path]!, id: path } : { error: 'not-found' as const } } })
const files = inc({ part: '== Part\n\n=== Deep\n' })
const source = '= Top\n\n{{ part }}\n\n== Last\n'
const numbers = renderWithDiagnostics(source, { ...headingNumbers(), ...files }).html
console.log('8925', [...numbers.matchAll(/number">([\d.]+)<\/span> (\w+)/g)].map((m) => `${m[1]} ${m[2]}`).join(', '))
const toc = renderWithDiagnostics(source, { ...tableOfContents(), ...files }).html
console.log('8925', [...toc.split('</nav>')[0]!.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]).join(' '))
const p = 'See [a](javascript:x) and [b][r].\n\n[r]: file:y\n'
for (const d of renderWithDiagnostics('{{ p }}\n', inc({ p })).diagnostics)
  console.log('8931', d.file, JSON.stringify(d.range), p.slice(d.range!.startOffset, d.range!.endOffset))
try { importDocument('[b]hi[/b]', { from: 'bbcode', labels: { footnoteBacklink: 'Back' } }); console.log('7006 no error') }
catch (e) { console.log('7006', (e as { reason?: string }).reason) }
console.log('7006', renderWithDiagnostics('{{ p @shift:1 }}\n', inc({ p: '====== Total $&\n' })).diagnostics[0]!.message)
```

Base:

```text
8925 1 Top, 1.1 Last
8925 Top Last
8931 p {"startOffset":4,"endOffset":21} [a](javascript:x)
8931 p {"startOffset":26,"endOffset":32} [b][r]
7006 no error
7006 A shift moves the heading "Total ${text}" outside levels 1 to 6; it is kept at level 6.
```

This branch:

```text
8925 1 Top, 1.1 Part, 1.1.1 Deep, 1.2 Last
8925 Top Part Deep Last
8931 p {"startOffset":8,"endOffset":20} javascript:x
8931 p {"startOffset":40,"endOffset":46} file:y
7006 unread-option
7006 A shift moves the heading "Total $&" outside levels 1 to 6; it is kept at level 6.
```

## Cases that I could not check against the issue texts

The other engine must agree on these. "Spec" means that a clause decides it; "open" means that none does.

1. Spec: a heading in a quote, a div, a list or a footnote takes no number and no entry, whether the container stands in the
   included file or around the include (C2-X-077).
2. Spec: numbers count the levels after `@shift` (C2-N-048), and a file included twice gives two entries.
3. Spec: a `::: toc` in an included file lists the headings of the whole document, not of its file.
4. Open: profiles `comment` and `minimal` write an include as its directive (C2-N-077), but transforms run before the profile
   and cannot see it. Its headings are therefore now counted and listed there (`1 Top`, then `1.2 Last`), although they are not
   written. On the base they were not. Leaving this case as it was would need the profile in the transform interface.
5. Open: a reference in an included file whose definition stands in an including file. C2-W-138 asks for the destination, but
   C2-N-063 counts the range in the file of the node. The range stays on the reference, as on the base. The same holds for a
   URL list attribute that such a definition gives.

## What did not match, and what is open

- The issue texts of 8925 and 8931 (see the top).
- `carrier-attribute-dropped` in an included file still has the range of the node, not of the attribute. C2-W-138 seems to
  ask for the attribute there too, but the task names only denied destinations, so it is unchanged.
- A URL list attribute with a scheme of the default deny list, such as `[a](/u){ping="javascript:x"}`, is written empty and
  reports nothing, also without an include. C2-H-160 asks for `destination-denied`. The behavior is on the base too and is unchanged.
- The `/import` entry still ignores `labels` for Markdown, GFM and Djot. Issue 7006 names BBCode only.
- The new `release-notes` job has `contents: write`, because a draft release is invisible without it. It writes nothing.

BLOCKED - the texts of carve issues 8925 and 8931 are not readable from this session (403), so both fixes follow the spec and need a check against their Expected sections
