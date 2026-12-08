/**
 * The base of every error carve-js throws on purpose (C2-T-006). A host catches all Carve refusals with one
 * `instanceof CarveError`; anything else is a defect or a host failure.
 */
export abstract class CarveError extends Error {
  abstract override readonly name: string
}
