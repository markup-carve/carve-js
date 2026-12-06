# Table preservation

`assessTablePreservation(tree, target)` reports which table fields a target loses. The targets are `html`, `markdown`, `plain` and `ansi`. Each finding has a JSON pointer, field and reason. `totalDiagnostics` counts all findings even when `maxDiagnostics` limits retained details. `complete` stays `false` because the matrix covers table structure only.

`renderWithTablePreservation(sourceOrTree, target, options)` assesses and renders one tree. Its `output` and `diagnostics` come from the existing target renderer; `preservation` is the table report. Set `strictPreservation` to throw `CarvePreservationError` when the report has findings, including when `maxDiagnostics` is zero.

```js
import { parse, assessTablePreservation, renderWithTablePreservation } from '@markup-carve/carve'

const tree = parse('|= Name |= Qty |\n| Apples | 3 |\n')
const report = assessTablePreservation(tree, 'markdown')
const rendered = renderWithTablePreservation(tree, 'html')
```

This replaces the 0.1 report shape and source conversion helper. The report does not promise that non-table content or host processing survives conversion.
