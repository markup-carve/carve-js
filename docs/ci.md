# CI and pre-commit

This repository provides a GitHub Action at `markup-carve/carve-js@<tag>` and pre-commit hooks named `carve-fmt`, `carve-fmt-write`, and `carve-lint`. Action inputs are `files`, `fmt`, `lint`, and `version`. Tags have no `v` prefix.

From Action tag 0.2.1 onward, the Action defaults to its own engine version. The `version` input overrides it. Earlier Action tags default to npm `latest`. For `markup-carve/carve-js@0.1.17`, set `version: 0.1.17` explicitly so a later npm release cannot change the engine used by that workflow.

A 0.1 document may fail 0.2 `fmt --check` because canonical spelling changed. Pin the 0.1 engine or run `carve upgrade` on the documents.

The 0.1 Action inputs `from-djot` and `portable` and the hooks `carve-lint-from-djot` and `carve-lint-portable` were removed in 0.2. The CLI also removed `lint --from-djot` and `lint --portable`. To check Djot habits, enable the `djot-` lint rules explicitly with `carve lint --rules`.
