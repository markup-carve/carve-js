// Makes the scan take its second reading, in parts that may end in notes, also for a content whose first reading takes no
// guess. Short inputs reach it only that way.
import { AltImages } from '../../src/alt-images.ts'

/** Runs `read` with each first reading given up at its first `%%` to settle. */
export function readInNotes<T>(read: () => T): T {
  const prototype = AltImages.prototype
  const { settles } = prototype
  prototype.settles = function (this: AltImages, ...args) {
    if (this.partsInNotes || this.mayGuess) return settles.apply(this, args)
    this.stopped = true
    return false
  }
  try {
    return read()
  } finally {
    prototype.settles = settles
  }
}
