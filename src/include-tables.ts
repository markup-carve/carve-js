// Generated from data/includes.json, data/limits.json and data/lint-rules.json by
// scripts/generate-include-tables.ts. Do not edit.

/** C2-N-061: one failure cause, its code, and whether it is tested before, by or after the resolver. */
export interface IncludeCause {
  name: string
  code: string
  stage: string
}

/** C2-N-061: the causes in the order they are tested. */
export const INCLUDE_CAUSES: ReadonlyMap<string, IncludeCause> = new Map([
  ["no-resolver", {"name":"no-resolver","code":"include-no-resolver","stage":"before_resolver"}],
  ["option-invalid", {"name":"option-invalid","code":"include-option-invalid","stage":"before_resolver"}],
  ["conflict", {"name":"conflict","code":"include-selection-conflict","stage":"before_resolver"}],
  ["depth", {"name":"depth","code":"include-depth","stage":"before_resolver"}],
  ["size-spent", {"name":"size-spent","code":"include-budget","stage":"before_resolver"}],
  ["count-spent", {"name":"count-spent","code":"include-budget","stage":"before_resolver"}],
  ["outside-root", {"name":"outside-root","code":"include-outside-root","stage":"resolver"}],
  ["not-found", {"name":"not-found","code":"include-not-found","stage":"resolver"}],
  ["unreadable", {"name":"unreadable","code":"include-unreadable","stage":"resolver"}],
  ["non-text", {"name":"non-text","code":"include-non-text","stage":"resolver"}],
  ["cycle", {"name":"cycle","code":"include-cycle","stage":"after_resolver"}],
  ["size-exceeded", {"name":"size-exceeded","code":"include-budget","stage":"after_resolver"}],
  ["section-missing", {"name":"section-missing","code":"include-section","stage":"after_resolver"}],
  ["region-invalid", {"name":"region-invalid","code":"include-region-invalid","stage":"after_resolver"}],
  ["lines-past-end", {"name":"lines-past-end","code":"include-lines-out-of-range","stage":"after_resolver"}],
  ["rows-past-end", {"name":"rows-past-end","code":"include-rows-out-of-range","stage":"after_resolver"}],
  ["cols-invalid", {"name":"cols-invalid","code":"include-cols-invalid","stage":"after_resolver"}],
  ["cols-duplicate", {"name":"cols-duplicate","code":"include-cols-duplicate","stage":"after_resolver"}],
])

/** C2-N-024: the option combinations that keep an include from being expanded. */
export interface IncludeConflict {
  name: string
  rule: string
  options: readonly string[]
}

export const INCLUDE_CONFLICTS: readonly IncludeConflict[] = [
  {"name":"cols_needs_table","rule":"requires_table_code","options":["cols"]},
  {"name":"rows_needs_table","rule":"requires_table_code","options":["rows"]},
  {"name":"section_with_code","rule":"exclusive","options":["section","code"]},
  {"name":"two_selections","rule":"at_most_one","options":["section","lines","region","rows"]},
]

export const INCLUDE_BYTES = 8388608
export const INCLUDE_COUNT = 1000
export const INCLUDE_DEPTH = 16

/** The message templates by include code, or by cause where a code has one per cause; `${name}` stands for a value. */
export const INCLUDE_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["include-budget",
    "Include \"${path}\" was not expanded: the included texts reach the size cap of ${limit} bytes."],
  ["include-cols-duplicate",
    "Include \"${path}\" was not expanded: @cols names the column ${name} twice."],
  ["include-cols-invalid",
    "Include \"${path}\" was not expanded: @cols ${reason}."],
  ["include-cycle",
    "Include \"${path}\" was not expanded: it would include a file that is already being included."],
  ["include-depth",
    "Include \"${path}\" was not expanded: it is nested deeper than ${limit} levels."],
  ["include-expanded-roundtrip",
    "Include \"${path}\" was expanded, so the roundtrip HTML holds the included content and not the directive."],
  ["include-heading-clamp",
    "A shift moves the heading \"${text}\" outside levels 1 to 6; it is kept at level ${level}."],
  ["include-lines-out-of-range",
    "Include \"${path}\" was not expanded: @lines starts past the last line of the file."],
  ["include-no-resolver",
    "Include \"${path}\" was not expanded: no include resolver is configured."],
  ["include-non-text",
    "Include \"${path}\" was not expanded: the file is not text."],
  ["include-not-found",
    "Include \"${path}\" was not expanded: the file does not exist."],
  ["include-option-invalid",
    "The include option ${option} has a key that is not an include option, so the include is not expanded. Correct it or remove it."],
  ["include-outside-root",
    "Include \"${path}\" was not expanded: the path leads outside the include root."],
  ["include-region-invalid",
    "Include \"${path}\" was not expanded: the region ${name} ${reason}."],
  ["include-rows-out-of-range",
    "Include \"${path}\" was not expanded: @rows starts past the last record."],
  ["include-section",
    "Include \"${path}\" was not expanded: no heading or block has the id ${name}."],
  ["include-selection-conflict",
    "Include \"${path}\" was not expanded: ${reason}."],
  ["include-unreadable",
    "Include \"${path}\" was not expanded: the file cannot be read."],
  ["include-unresolved",
    "Include \"${path}\" could not be resolved."],
  ["count-spent",
    "Include \"${path}\" was not expanded: the document reaches the cap of ${limit} includes."],
])

/** C2-B-206: one message for each invalid include option cause, in catalog order. */
export const INCLUDE_OPTION_MESSAGES: readonly string[] = [
  "The include option ${option} has a key that is not an include option, so the include is "
    + "not expanded. Correct it or remove it.",
  "The include option ${option} repeats a key that stands earlier in the directive, so the "
    + "include is not expanded. Correct it or remove it.",
  "The include option ${option} needs a value, so the include is not expanded. Correct it or "
    + "remove it.",
  "The include option ${option} has a value outside the shape of its key, so the include is "
    + "not expanded. Correct it or remove it.",
]
