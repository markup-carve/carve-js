/** Require a value after its index or map key has been established by the caller. */
export function required<T>(value: T | undefined): T {
  if (value === undefined) throw new RangeError('Expected value is absent')
  return value
}
