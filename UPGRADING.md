# Upgrading carve-js to 0.2.1

The 0.2.1 public API settles the names and types shared with the Carve specification. Update callers at the same time as the package. The [API guide](docs/api.md#migrating-to-the-settled-public-types-in-021) has examples and the full type migration.

| Before (0.2.0) | After (0.2.1) |
|---|---|
| `startByte`, `endByte` in layout and source patch ranges | `startOffset`, `endOffset` in the shared `ByteRange` |
| Include causes such as `not_found` and layout `marker_line` | `not-found` and `marker-line` |
| A free-form labels map; `details` or `spoiler` for an extension | `Labels` with 15 checked core keys; `carve.details` or `carve.spoilerBlock` for the block extensions |
| `tabsExtensions` plus `tabsRenderer` on the root entry | `tabs()` from `@markup-carve/carve/extensions`, passed to `render` as a bundle |
| Root `ImportOptions` beside the import entry's `ImportOptions` | Root `CoreImportOptions`; the import entry keeps `ImportOptions` |
| `linkPolicy({ allowedSchemes, deniedSchemes })` | `linkPolicy({ allow, deny })`, with the same fields as `UrlPolicy` |
| Invalid extension factory options throwing `Error` or `RangeError` | `CarveOptionError` with the option name and path |
| Plain string diagnostic codes and allowed losses | Exported `DiagnosticCode` and `RenderLossCode` unions |
| `createEditorSession(source, { positions: false })` compiles and fails at runtime | `EditorSessionOptions` permits only `positions: true` |
| `RenderOutput` from `renderWithDiagnostics` | `RenderResult` with the same fields |
| `exportDocument('markdown', tree)` or `exportTargets()` | `toMarkdown(tree)` or the registered writer; `EXPORT_TARGETS` lists the formats |
| Mutable shared export target and writer arrays | Frozen `EXPORT_TARGETS`, `RESERVED_WRITER_TARGETS`, and `exportWriters` |

`writeDocument` takes only the built-in `html` and `carve` targets. Register a custom writer on `createWriterRegistry()` and call `registry.write(target, tree)`. The import, export, extension, session, and result types are exported from their owning entries. Source results use `source`; results that contain a document use `tree`.
