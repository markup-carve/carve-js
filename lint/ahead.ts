/**
 * The rows of data/lint-rules.json with the new rows of data/lint-rules-ahead.json at their places by id: rules of the
 * specification newer than the pin. A row the pin already holds is stale and has to leave the file.
 */
export function catalogRows<T extends { id: string }>(json: string, ahead: string): T[] {
  const rows = (JSON.parse(json) as { rules: T[] }).rules
  for (const row of (JSON.parse(ahead) as { rules: T[] }).rules) {
    if (rows.some((own) => own.id === row.id)) throw new Error(`lint-rules-ahead: the pin already has ${row.id}`)
    insertById(rows, [row])
  }
  return rows
}

/** Puts `added`, all of one id, in front of the first row of a later id. */
export function insertById<T extends { id: string }>(rows: T[], added: readonly T[]): void {
  const at = rows.findIndex((row) => row.id > added[0]!.id)
  rows.splice(at < 0 ? rows.length : at, 0, ...added)
}
