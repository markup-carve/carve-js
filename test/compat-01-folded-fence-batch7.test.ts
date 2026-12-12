import { expect, it } from 'vitest'
import { format, render } from '../src/index.js'
import cases from './fixtures/compat-01-folded-fence-batch7.json'

interface Case { source: string; expected: string; golden: string; formatted: string }

function pin(name: string, entry: Case | undefined): void {
  if (entry === undefined) throw new Error(`Missing compatibility fixture for ${name}`)
  it(name, () => {
    expect(entry.expected.replace(/\n$/, '')).toBe(entry.golden)
    expect(render(entry.source)).toBe(entry.expected)
    expect(format(entry.source)).toBe(entry.formatted)
    expect(render(entry.formatted)).toBe(entry.expected)
    expect(format(entry.formatted)).toBe(entry.formatted)
  })
}

pin('compat 0.1 folded fence o4c0t2', cases[0])
pin('compat 0.1 folded fence o4c0t2-2blank', cases[1])
pin('compat 0.1 folded fence o4c0t4', cases[2])
pin('compat 0.1 folded fence o4c0t4-2blank', cases[3])
pin('compat 0.1 folded fence o4c2t2', cases[4])
pin('compat 0.1 folded fence o4c2t2-2blank', cases[5])
pin('compat 0.1 folded fence o4c2t4', cases[6])
pin('compat 0.1 folded fence o4c2t4-2blank', cases[7])
pin('compat 0.1 folded fence o5c0t2', cases[8])
pin('compat 0.1 folded fence o5c0t2-2blank', cases[9])
pin('compat 0.1 folded fence o5c0t4', cases[10])
pin('compat 0.1 folded fence o5c0t4-2blank', cases[11])
pin('compat 0.1 folded fence o5c2t2', cases[12])
pin('compat 0.1 folded fence o5c2t2-2blank', cases[13])
pin('compat 0.1 folded fence o5c2t4', cases[14])
pin('compat 0.1 folded fence o5c2t4-2blank', cases[15])
pin('compat 0.1 folded fence o6c0t2', cases[16])
pin('compat 0.1 folded fence o6c0t2-2blank', cases[17])
pin('compat 0.1 folded fence o6c0t4', cases[18])
pin('compat 0.1 folded fence o6c0t4-2blank', cases[19])
pin('compat 0.1 folded fence o6c2t2', cases[20])
pin('compat 0.1 folded fence o6c2t2-2blank', cases[21])
pin('compat 0.1 folded fence o6c2t4', cases[22])
pin('compat 0.1 folded fence o6c2t4-2blank', cases[23])
pin('compat 0.1 folded fence ordered-c0t5', cases[24])
pin('compat 0.1 folded fence more-c0t4', cases[25])
pin('compat 0.1 folded fence quote-c1t4', cases[26])
pin('compat 0.1 folded fence more-c2t4', cases[27])
pin('compat 0.1 folded fence ordered-c3t5', cases[28])
pin('compat 0.1 folded fence quote-c3t4', cases[29])
pin('compat 0.1 folded fence long', cases[30])
pin('compat 0.1 folded fence shortCloser', cases[31])
pin('compat 0.1 folded fence shortCloserT4', cases[32])
pin('compat 0.1 folded fence quoteA', cases[33])
pin('compat 0.1 folded fence orderedA', cases[34])
pin('compat 0.1 folded fence siblingA', cases[35])
pin('compat 0.1 folded fence twoBlank', cases[36])
