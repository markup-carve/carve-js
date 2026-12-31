// Writers for content nested without a small bound, as the copies of snippets are: one level costs no stack.

/** Yields a slot to be written and resumes with its text, or with another result. */
export type NestedWriter<Slot, Result = string> = Generator<Slot, Result, Result>

/** The text of `root`, with every slot a writer yields written by `write`. An error ends the run without resuming a writer. */
export function writeNested<Slot, Result = string>(root: Slot, write: (slot: Slot) => NestedWriter<Slot, Result>): Result {
  const open: NestedWriter<Slot, Result>[] = []
  let writer = write(root)
  let step = writer.next()
  for (;;) {
    if (step.done !== true) {
      open.push(writer)
      writer = write(step.value)
      step = writer.next()
      continue
    }
    const parent = open.pop()
    if (parent === undefined) return step.value
    writer = parent
    step = writer.next(step.value)
  }
}
