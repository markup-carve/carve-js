import { sourceConforms } from '../../scripts/written-source.ts'

const ended = (source: string): string => source.endsWith('\n') ? source : `${source}\n`

/** Matches a source, or one line of it, that stands for `expected` under C2-W-166: a repair may take other backslashes. */
export function writtenAs(expected: string): string {
  const matcher = {
    $$typeof: Symbol.for('jest.asymmetricMatcher'),
    asymmetricMatch: (written: unknown) => typeof written === 'string' &&
      expected.endsWith('\n') === written.endsWith('\n') &&
      sourceConforms(ended(expected), ended(written), () => true),
    toString: () => 'writtenAs',
    toAsymmetricMatcher: () => `writtenAs(${JSON.stringify(expected)})`,
  }
  return matcher as unknown as string
}
