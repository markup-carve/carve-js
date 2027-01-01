# Engine commands and flags

`carve ast --view render FILE` writes the resolved render view as a bare JSON tree, including the `origin` of each
admitted snippet copy. `--view parsed` is the default and keeps the authored tree. The render view is transient, so
`--view render --envelope` is a usage error. Both views use the usual include flags.

`spec/0.2/tooling.md` specifies the commands every engine offers ([engine notes](engine.md#command-line)). The `carve` program of this package adds the commands and flags below, which the 0.1 command line had. They are engine features: the specification leaves them to each engine (C2-T-003), and no other engine has to offer them.

## Common commands

```sh
npx carve README.crv > README.html
npx carve fmt --check README.crv
npx carve lint README.crv
npx carve lint --llms README.crv
npx carve lint --heading-ids lower README.crv
npx carve lint --upgrade legacy.crv
npx carve import --from html page.html
npx carve import --from markdown README.md
npx carve upgrade --check legacy.crv
npx carve upgrade --registered-extension wikilinks legacy-wiki.crv
npx carve fix --write notes.crv
npx carve flatten book.crv > book-all.crv
npx carve diff old.crv new.crv
npx carve merge base.crv ours.crv theirs.crv
```

`carve upgrade` rewrites a Carve 0.1 document into 0.2 so it renders the same. `carve fix` rewrites Markdown and Djot habits such as `**b**` to their Carve spelling. `carve flatten` writes a document with its includes expanded in place. `carve diff` writes the JSON Patch between the trees of two files. `carve git diff` and `carve git merge` are the Git drivers that the [README](../README.md#semantic-git-diffs-and-merges-with-carve-js) sets up.

`carve merge [--json | --keep-layout] BASE OURS THEIRS` merges three source files through `mergeTree`. A clean merge writes canonical
Carve and exits 0. A structural conflict exits 1 with `carve[merge-conflict]:` on standard error; plain mode writes
no standard output. With `--json`, both results are JSON on standard output, including the conflict result at status
1. Missing files and bad flags exit 2. The command accepts neither standard input shorthand nor `--write`.

`--keep-layout` keeps the source layout of OURS outside the changed blocks: the command builds `createSourcePatch` from
a `parseWithLayout` snapshot of OURS to the merged tree and writes OURS with that patch applied. When no safe patch
exists it writes the canonical output, exits 0 and prints one warning line on standard error. `--keep-layout` cannot
be combined with `--json`.

`carve lint --llms` writes a compact summary grouped by rule. Each group gives its clause ids, one fix hint, and up to eight `line:column` locations. It shows at most twenty groups and reports omitted rules. The exit status is the usual `lint` status. Use `--json` for the full diagnostic report; `--llms` cannot be combined with `--json` or `--fix`.

```sh
carve flatten book.crv > book-all.crv
carve fix notes.md.crv > notes.crv
carve fix --write docs/*.crv
carve lint --fix --write --json docs/*.crv
carve upgrade --migrate --write legacy.crv
carve import --from gfm --directory docs --output docs-carve
carve render -o page.html page.crv
carve lint --strict --ignore vendor/third-party.crv book.crv
```

## `carve flatten`

`carve flatten [FILE...]` writes each file as one Carve document with every include expanded in place, through the Carve writer. `fmt` keeps an include as its directive (C2-N-005); `flatten` is the command that replaces it with the included blocks, for a host that has no file system behind it. The library call `flatten` does the same on a parsed tree ([API](api.md#includes)).

Includes resolve as in `render`: below the directory of the entry file, or below `--include-root DIR`. Standard input expands only with `--include-root`. Frontmatter of an included file is dropped, since it renders nothing. Where an include inside a container brings in a definition or a later metadata block, that block stands at the top level, directly after the outermost block that holds the include.

A file fails with status 1 and the run goes on with the next file when:

- an include did not expand: its entries are written on standard error and the category is `include-unresolved`;
- the flattened document would render differently from the expanded one, with the category `flatten-changed`. Footnote, link reference and abbreviation keys are looked up per file (C2-N-054, C2-N-055), so two included files that each define `[^n]` give two notes, and one flattened file would give one;
- the writer cannot spell the tree: `writer-refused`.

## `carve fix` and `carve lint --fix`

`carve fix` is `carve lint --fix`, with the flags of `lint` except `--fix` itself. It rewrites the Markdown and Djot habits that Carve 0.2 reads as literal text, each to the replacement that the message of its lint rule names:

| Rule | Before | After |
| --- | --- | --- |
| `markdown-strong-double-star` | `**b**` | `*b*` |
| `markdown-strikethrough-double-tilde` | `~~s~~` | `{~s~}` |
| `djot-emphasis-underscore` | `_i_` | `/i/` |
| `djot-intraword-underscore` | `snake_case_name` | `snake{/case/}name` |
| `djot-subscript-tilde` | `H~2~O` | `H{,2,}O` |
| `djot-superscript-caret` | `x^2^` | `x{^2^}` |
| `deprecated-bare-strike` | `~s~` | `{~s~}` |
| `deprecated-bare-highlight` | `=h=` | `{=h=}` |
| `djot-plus-bullet` | `+ item` | `- item` |
| `heading-closing-hashes` | `# Title ##` | `# Title` |
| `thematic-break-spelling` | `---` | `***` |
| `plus-attach` | `- +` above `text` | `- text` |
| `deprecated-semantic-name-form` | `:kbd[Ctrl]` | `[Ctrl]{kbd}` |

`plus-attach` (C2-W-162) is off by default. Enable it with `carve fix --rules '{"plus-attach":"on"}' doc.crv`. It rewrites a column-0 plus (C2-B-240 to C2-B-253) to the plus-free form it reads as. A `+` alone on a line directly below a list item or a quote becomes a blank line, and the block below it is indented by the item's content column or prefixed with the quote mark. `- +` (or `- [ ] +`) is joined with the line below it. The replacement covers the plus line through the last line of the attached block, so `- a`, `+`, ```` ```sh ````, `make`, ```` ``` ```` becomes `- a`, a blank line, then the fence indented by two spaces. A `+` that the parser refuses stays as written; `plus-refused` reports why.

For `snippet-in-heading-id`, the fixer puts an id line above a heading whose generated id depends on a snippet. It uses the heading text without the snippet, and updates links and cross-references to the old id. It leaves the heading alone if the id is taken or a reference cannot be rewritten safely.

Under `--fix` each rule keeps the state it has under `lint` (C2-T-049, C2-T-031). `markdown-strong-double-star`, `markdown-strikethrough-double-tilde` and `heading-closing-hashes` are on. The `deprecated-` rules and `thematic-break-spelling` are migration notices (C2-W-156): they rewrite only a document that declares a Carve version below 0.2, under `--upgrade`, or when `--rules` turns them on, and `--rules` turning one off keeps it off over both. The `djot-` rules are off unless `--rules` turns them on; `--upgrade` does not. So `carve fix` leaves `a =x= b` in a 0.2 document as written, and `carve fix --upgrade` writes `a {=x=} b`. A rule whose message offers two replacements, such as `deprecated-bare-underline` (braced underline or the slash pair), has no fix.

`carve lint` reports the separator row of a pasted Markdown table, such as `|---|`, as `markdown-table-separator-row` when every cell has three or more hyphens. The rule is on by default and has no fix: mark the header cells with `|=` and delete the row, or convert the table with `carve import --from gfm`. A row with a shorter run gets the migration notice `deprecated-separator-row`.

A fix is applied only when it holds:

- Where two rules report one range with different replacements, the range is left as written. `~t~` is Djot subscript and also the 0.1 strike, so `carve fix --upgrade --rules '{"djot-subscript-tilde":"on"}'` leaves it, `carve fix --upgrade` writes the strike, and `--upgrade --rules '{"djot-subscript-tilde":"on","deprecated-bare-strike":"off"}'` the subscript.
- The fixed source is parsed once, and a fix whose node does not stand where the finding started is dropped. A `+ item` line directly below paragraph text becomes no list item with `-` either, so it stays.
- Fixes repeat until a pass changes nothing, so a habit nested in another is fixed too.

Without `--write`, the fixed source goes to standard output, and `FILE: fixed RULE COUNT, ...` and the entries that remain go to standard error. With `--write` (`-w`), each changed file is replaced and the remaining entries are the product, as lines or with `--json` as a report. The status is that of `lint` on the fixed source. `--write` without `--fix`, and `--json` without `--write`, are refused with `usage`.

## `carve upgrade --write`

A file is written only when its 0.2 HTML matches the 0.1 HTML, or differs only by documented changes. Otherwise the whole file stays as it was, including rewrites that are listed in its records, the status is 1, and standard error has the line `carve: FILE not written: its HTML would change`. With `--json` that line is left out; `check` is `mismatch`, or `explained` for a loss that has no 0.2 spelling, such as an attachment boundary of U-439.

## `carve upgrade --migrate`

`--migrate` is the `fmt --migrate` of 0.1. Before the upgrade reads a 0.1 file, a cross-reference `</#id>` or a reference label that misses its target only by case is respelled to that target, when exactly one target matches it. Each respelled line gets a `case-reference` record of class `rewrite`. A reference with several candidates is left for `lint`.

## `carve upgrade --json`

`--json` writes one report on standard output and nothing on standard error:

```json
{
  "schemaVersion": 1,
  "engine01": "0.1.17",
  "notices": [{ "entry": "U-079", "message": "render options of the host are not in the document; ..." }],
  "files": [{ "file": "old.crv", "changed": true, "check": "pass", "records": [] }]
}
```

Each record has `entry`, `class`, `line` and `message`, and where they apply `range`, `status` and `lint`. `class` is `rewrite`, `escape`, `report`, `none`, `summary`, `unverified-explanation` or `mismatch`; `status` is `no-mapped-row`. `range` counts UTF-8 bytes of the input, as the ranges of every other report do. The records are those of `upgrade` from `@markup-carve/carve/upgrade` ([API](api.md#upgrade)). Without `--json`, each record is a line on standard error, followed by the `U-079` notice.

## `carve import --directory`

`carve import --from gfm --directory SOURCE --output TARGET` converts a tree of Markdown files, as `migrate --from markdown --directory` did in 0.1. `--from markdown` reads strict CommonMark instead. Each file is imported as `importDocument` imports it:

- A `.md` or `.markdown` file (the extension in any ASCII case) becomes a `.crv` file at the same path. Another regular file is copied with its permission bits. A symlink or special file is skipped and listed in the report.
- A local link or image to a converted file is rewritten to its `.crv` name once its target and fragment are found in the output. A fragment that matches one heading id only without regard to case is respelled to that id, with a `link-fragment-case-rewritten` hint. A missing file or fragment, a site-root path, a path outside `SOURCE` and a fragment into a copied file are left as written and reported. A URL in raw HTML is checked but never rewritten. With `--from gfm` a fragment means what it means on GitHub: an id written in raw HTML stays, and the anchor GitHub gives a heading, such as `#intro-1` for the second `# Intro`, becomes the id of that heading. `--from markdown` leaves such a fragment as written.
- `TARGET/migration-report.json` holds `schemaVersion`, `sourceFormat`, and `files`: each with its `source`, `output`, its import `diagnostics` and its `links`, each link `rewritten`, `valid` or `unresolved` with a `reason`. It also holds `assets`, `skipped`, and `review`, the files with an unresolved link or a loss.

GFM import diagnostics include `import-assessment` records for source constructs. These records do not put a file in `review`; that list still names losses and unresolved links. `maxLosses` limits losses, not assessments.

`TARGET` must not exist and must lie outside `SOURCE`. Two inputs that map to one output, such as `a.md` and `a.markdown`, are refused. The tree is built beside `TARGET` and moved into place at the end, so a refused run leaves no output; these refusals have the category `usage`, and a file that cannot be read has `input-unreadable`. The summary line goes to standard output. The status is 0, or 1 under `--strict-losses` when a file needs review or an entry was skipped. `--directory` takes no file and refuses `--raw-html`, `--adapter`, `--list-table` and the loss report flags.

## Flags on the specified commands

- `-o FILE`, `--output FILE` on `render`, `fmt`, `import` and `flatten`: the product of the run goes to `FILE` instead of standard output. What the files before a failure produced is written too. A failed run that produced nothing leaves `FILE` as it was. `FILE` may be one of the inputs. It stays as it was if the run has no result for that input: the run stopped before it, or could not convert it. `fmt` refuses it with `--write`, `--check` or `--diff`, and every command refuses it when a report names the same path.
- `--strict` on `render` and `lint`: a file that wrote any entry ends with status 1, a hint included. `render --strict` still writes the HTML; `--strict-losses` is the flag that withholds it.
- `--upgrade` on `lint`: turns on the migration notices, the rules that report 0.2 text which 0.1 read differently. A document whose line-1 frontmatter declares `carve: 0.1` gets them without the flag (C2-W-156).
- `--ignore FILE-ID` on `lint`, repeatable: the entries of that file are dropped. An included file is named by its id, its path from the include root; the entry file by its name as given.

## Migrating the command line in 0.2.1

| 0.2.0 | 0.2.1 |
| --- | --- |
| `--version` writes `0.2.0` | writes `carve-js 0.2.1`; take the text after the first space for the version (C2-T-081) |
| `carve merge`, `carve migrate`, `carve portability`, `carve trace` render a file of that name when one exists | the command word is always the command; write `carve render merge` for such a file |
| `carve fix --help` prints the usage of `lint`; `carve fix --no-fix` runs a plain lint | `fix` is its own command: its usage names `fix`, and `--fix` and `--no-fix` are refused with `usage` |
| `upgrade --json`: `range` in UTF-16 code units | in UTF-8 bytes |
| `upgrade --json`: class `unverified explanation`, status `no mapped row` | `unverified-explanation`, `no-mapped-row` |
| `upgrade --json`: no version field, the `U-079` notice on standard error | `schemaVersion: 1`, the notice in `notices`; standard error stays empty |
| `carve[upgrade-force-ignored]:` when `--force` meets a failed HTML check | `carve: --force cannot override the HTML check`; the status is unchanged |
| a writer refusal also writes `carve[CODE]: MESSAGE` for each entry that is no loss | those entries are diagnostic lines, `FILE: SEVERITY CODE MESSAGE` |
| an error the program does not expect is `carve[usage]:` with status 2 | `carve: internal error:` with the stack trace and status 70; `CarveReversiblePatchError` is `ast-json-invalid` and `CarvePreservationError` is `render-loss` |
| `--include-root=` (empty) or `--include-root FILE` runs, and a missing entry file is reported before the root | refused with `usage`, status 2, before any document is read, also without an include (C2-T-018, carve#7871) |
| `--superscript` and `--highlight` on `import` | unchanged; they are the `engine_flags` rows of `data/cli.json` for `carve-js` |

## Migrating from the 0.1 command line

The `carve` program of 0.1.x took the commands and flags below, which 0.2 removes or renames. The specification's map of the 0.1 flags is in the command line section of `spec/0.2/UPGRADING.md`; this table lists every flag of this package's 0.1 program that 0.2 drops.

| 0.1 | 0.2 |
| --- | --- |
| `render --html` | `carve render`, or `render --to html`; HTML is the default |
| `render --markdown`, `--md` | `carve render --to markdown` |
| `render --plain`, `--plain-text` | `carve render --to plain` |
| `render --ansi`, and `carve --ansi FILE` | `carve render --to ansi` |
| `render --carve` | `carve fmt`; `carve fmt --from-ast` writes a 3.0 tree as source |
| `render --json`, `render --ast` | `carve ast` |
| `render --from-json` | `--from-ast` on `render` and `fmt`; migrate an older tree first with `carve migrate-ast` |
| `render --no-raw-html`, `render --safe` | the default; `--raw-html` turns raw HTML on |
| `render --profile-base-host HOST` | no flag; a library host registers `linkPolicy({ baseHost })` from `@markup-carve/carve/extensions` ([navigation](extensions-navigation.md)) |
| `render --stamp-info`, `render --stamp-check` | none; 0.2 source carries no stamp. The `carve` key of line-1 frontmatter declares the version, and `carve upgrade --check FILE` exits with 1 when the upgrade would change the file |
| `fmt --stamp`, `fmt --stamp-block` | none; no stamp is written |
| `fmt --stdout`, `fix --stdout` | removed; without `--write`, `fmt` and `fix` write the result to standard output |
| `fmt --migrate` | `carve upgrade --migrate`, described above |
| `fix --check` | no flag; `carve lint` reports the findings that `fix` rewrites, and `carve fix FILE \| cmp -s - FILE` tells whether a fix would change the file |
| `lint --rule ID`, `lint --platform NAME` | `carve lint --rules '{"ID":"on"}'`, `--platforms '["NAME"]'` |
| `lint --from-djot` | removed; turn the `djot-` rules on by id in `--rules`; `--upgrade` does not turn them on |
| `lint --caption-hints` | removed; `caption-looking-paragraph` is on by default |
| `lint --extension citations` | `--extensions '["carve.cite"]'` registers the citations extension |
| `lint --portable` | removed; it did nothing in 0.1.x either |
| `migrate --from html\|markdown\|djot\|bbcode` | `carve import --from html\|gfm\|djot\|bbcode`; `--from markdown` reads strict CommonMark |
| `migrate --adapter`, `--list-table`, `--output`, `--directory` | the same flags on `carve import` |
| `migrate --check-loss`, `migrate --report FILE` | `carve import --strict-losses`, `--report-losses FILE` |
| `migrate --mode roundtrip` | `carve import --raw-html` keeps comments and raw elements |
| `merge` | `carve merge [--json \| --keep-layout] BASE OURS THEIRS`; canonical source, OURS with its layout kept, or a typed JSON result |
| `portability`, `trace` | none; Djot portability checks and the decision trace are not part of 0.2 |
| `-h`, `-V` | accepted aliases for `--help`, `--version` |

A first operand `migrate`, `merge`, `portability` or `trace` is always the command word, even when a file of that name
exists. The removed commands are refused with migration guidance and status 2. Name the command to open such a file:
with a file named `trace` containing `A word.`:

```text
$ carve trace
carve[usage]: command trace was removed; the parser trace command was removed in Carve 0.2

$ carve render trace
<p>A word.</p>
```

The removed lint switches and output aliases produce a usage error with migration guidance.
An old Action tag still defaults to npm `latest`: set its `version` input to the matching 0.1 release. From Action
tag 0.2.1 onward, the default engine version matches the Action tag. For 0.1 source, use `carve upgrade` before
running 0.2 `fmt --check`, or keep the Action's `version` on 0.1.17.

### JSON report migration

The report flags still exist, but their JSON shapes changed. Update consumers by reading `files[]` first:

| 0.1 report | 0.2 report | Migration |
|---|---|---|
| `lint --json`: array of `{file,line,column,start,end,rule,message}` | `{files:[{file,diagnostics:[{code,severity,channel,path,range,line,column,message}],suppressed}]}` | For each file, iterate `diagnostics`; use `code` for `rule` and `range` for offsets. Read `suppressed` separately. |
| `--report-includes`: `{dependencies:[{id,resolved}]}` | `{files:[{file,dependencies:[{path,read,file}]}]}` | Iterate each file's dependencies; `path` is the authored directive, `file` is the resolved file and `read` records the result. |
| `--report-losses`: `{file,losses,totalLosses,truncated}` | `{files:[{file,diagnostics,suppressed}]}` | Filter diagnostics by the loss channel; count them per file. The old summary fields are absent. |
| `migrate --report`: `{schemaVersion,sourceFormat,mode,adapter,...}` | `import --report-losses`: the diagnostics report above | Keep source format, mode and adapter in the caller's configuration; the loss report no longer carries them. |

For example, replace `oldReport.map(row => row.rule)` with
`report.files.flatMap(file => file.diagnostics.map(row => row.code))` when consuming `lint --json`.
