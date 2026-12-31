# Report: cloud/b1-js-export

Base: `fix/markdown-export-after-024` at `94cf18d1`.

One of the three issues is fixed (8928). The other two (8934, 8936) are NOT done.

## The block

The text and comments of issues 8934, 8936 and 8928 could not be read. The session is limited to `carve-js`: both
`api.github.com/repos/markup-carve/carve/issues/N` and `github.com/markup-carve/carve/issues/N` answered 403
("GitHub access to this repository is not enabled for this session"). Cloning `carve`, `carve-php` and `carve-rs` over
https worked. The clones hold no text of the three issues.

So no "Expected" section was compared, for any of the three. The fix for 8928 rests on the spec and on the one-line
description in the task. For 8934 and 8936 the spec states that the output of the Markdown and ANSI exports is engine
behavior outside it (writer.md, "Out of scope", C2-T-003), so nothing readable decides the expected bytes.

## 8928: fixed

`src/extensions/navigation/links.ts`: `carve.autolink` matched `mailto:` in any case but recognized the scheme only in
lower case, so it put a second `mailto:` in front of `MAILTO:a@b.co`. It now takes any match with a colon as a URL; an
address it matches holds no colon.

- C2-X-073: a bare `mailto` URL in text becomes a core autolink.
- C2-A-216: only the email form carries `text`; a URL gives `href` alone, as written.
- The result now equals that of the angle autolink `<MAILTO:a@b.co>`, which the test asserts.

Repro, `a.crv` holding `MAILTO:a@b.co and a@b.co`:

```
npx tsx cli/main.ts render --extensions '["carve.autolink"]' a.crv
before: <p><a href="mailto:MAILTO:a@b.co">MAILTO:a@b.co</a> and <a href="mailto:a@b.co">a@b.co</a></p>
after:  <p><a href="MAILTO:a@b.co">MAILTO:a@b.co</a> and <a href="mailto:a@b.co">a@b.co</a></p>
```

Changelog line:

- `autolink()` (`carve.autolink`) links a bare `MAILTO:a@b.co` to the URL as written, not to `mailto:MAILTO:a@b.co`.

Cases to compare with the issue and the other engine:

- The scheme keeps its case in `href` and in the visible text. Chosen from C2-A-216; if the issue expects a lowercase
  `href`, this must change.
- `allowedSchemes: ['MAILTO']` links neither addresses nor `mailto:` URLs. Unchanged, the spec does not decide it.
- `MAILTO:a@b.co?subject=x` leaves `?subject=x` outside the link, as `mailto:` in lower case does. Unchanged.
- `urlPolicy` reads the scheme in any case: `allow: ['mailto']` keeps the link, `deny: ['mailto']` empties the `href`.
- carve-php has the same case-sensitive test in `src/Extension/View/Autolinks.php:66`.

## 8936: not fixed, bug confirmed

`toAnsi` with `useColors: false` on `| x<TAB>y | z |` and `| long cell | w |` writes:

```
"┌───────────┬───┐\n│ x\ty       │ z │\n│ long cell │ w │\n└───────────┴───┘\n"
```

The tab is counted as one column but the terminal moves to its next tab stop, so the right border shifts. The width is
taken in `boxTable` and the cell text in `cellText`, both in `src/export/text.ts`. carve-rs has the same structure.

Open, needs the "Expected" section:

- what replaces the tab: one space, a fixed number of spaces, or spaces up to a tab stop, and counted from where;
- whether a tab in a code span of a cell is treated the same;
- whether the plain-text export, which draws no box, changes too.

## 8934: not fixed

What the exports write on the base for `*[HTML]: Hyper` and a paragraph `HTML and HTML`:

```
markdown: "*[HTML]: Hyper\n\n<abbr title=\"Hyper\">HTML</abbr> and <abbr title=\"Hyper\">HTML</abbr>\n"
plain:    "HTML (Hyper) and HTML (Hyper)\n"
```

Markdown writes the definition line and also `<abbr>` at each use, while plain text and ANSI leave out a definition line
whose expansion they wrote. Whether the issue is about that, and which of the two forms should stay, is not known here.
`docs/export.md` is unchanged for the same reason.

Open, needs the "Expected" section: which form stays; a definition no text uses; a use inside `[HTML]{abbr=X}`; a use
the derived-text budget refuses; a second definition of one key; the effect on GFM import, which reads `*[HTML]: ...`.

## Tests

| Command | Result |
|---|---|
| `npx vitest run test/navigation-extensions.test.ts`, new test before the fix | 2 failed, 52 passed |
| `npx vitest run test/navigation-extensions.test.ts test/export test/extensions test/public-api` | 69 files passed, 871 tests passed, 1 skipped; `test/export.test.ts` did not load, since the `spec` submodule was not checked out |
| `npx vitest run test/export.test.ts test/export/`, submodule checked out | 59 passed, 1 skipped |
| `npx vitest run --config cli/vitest.config.ts cli/test/engine-commands.test.ts` | 24 passed |
| `tsc -p` for `tsconfig.json`, `proptest/tsconfig.json`, `upgrade/engine-0.1/tsconfig.json` | clean |
| `eslint --max-warnings=0` over the paths of `npm run lint` | clean |
| `check-type-ratchet`, `check-mock-isolation`, `check-runtime-cycles` | clean |

The skipped test was skipped before this branch. The new test has three cases; the third, `mailto:A@B.co`, passed
before the fix and guards the lower-case path.

Not run: the full `npm test`, the full `npm run test:cli` and `npm run test:lint` (neither `cli` nor `lint` changed), and
the performance suite.

Speed: `render` with `autolink()` on 131,100 bytes, five interleaved pairs of runs with 120 renders each. Medians in ms,
before: 21.0, 20.9, 21.2, 22.1, 20.7. After: 20.6, 20.2, 23.0, 20.9, 19.6. Not slower beyond the noise.

## Points of the task that did not match

- The issues are not readable from this session, although they are public.
- C2-N-068, named as an example of a clause id, is about include messages and plays no part here.
- "One commit per issue" gives one fix commit, since two issues are open.
- `CHANGELOG.md` is untouched, and no pull request was opened.

## Still open

- 8934 and 8936, once their "Expected" sections are available.
- A comparison of the 8928 output with its "Expected" section.

BLOCKED - the text of issues 8934, 8936 and 8928 is not readable from this session (403); 8928 is fixed from the spec, 8934 and 8936 are not done
