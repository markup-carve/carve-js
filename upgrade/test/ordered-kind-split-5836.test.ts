import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'

const reports = (source: string): { entry: string, line: number }[] =>
  upgrade(source).records.filter((record) => /^U-(397|398|403|404)$/.test(record.entry))
    .map((record) => ({ entry: record.entry, line: record.line }))

// Port of carve-js 0.1.17 test/ordered-dialect-boundaries.test.ts, fixtures `alpha then roman v` and
// `roman then alpha i` (carve-js#5836): 0.2 splits the second list where 0.1 read one (C2-B-042, C2-B-044).
describe('U-397, U-398, U-403, U-404: a list that 0.2 splits by letter style is reported where it stands', () => {
  it('reports the split of a later list', () => {
    expect(reports('a.  first 1\nb.  first 2\n\n\n\nv.  second 1\nvi.  second 2\n')).toEqual([{ entry: 'U-397', line: 6 }])
    expect(reports('i.  first 1\nii.  first 2\n\n\n\ni.  second 1\nj.  second 2\n')).toEqual([{ entry: 'U-398', line: 6 }])
  })

  it('reports the split inside a container and with the parenthesis delimiter', () => {
    expect(reports('- v) one\n  vi) two\n')).toEqual([{ entry: 'U-404', line: 1 }])
    expect(reports('> i) a\n> j) b\n')).toEqual([{ entry: 'U-403', line: 1 }])
    expect(reports('Text.\n\nv.  x\n\n\nvi.  y\n')).toEqual([{ entry: 'U-397', line: 3 }])
  })

  it('reports nothing where the style does not change', () => {
    expect(reports('a.  first 1\nb.  first 2\n\n\n\ni.  second 1\nii.  second 2\n')).toEqual([])
    expect(reports('i.  x\nii.  y\n')).toEqual([])
    expect(reports('1.  x\n2.  y\n')).toEqual([])
  })
})
