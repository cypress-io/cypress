import through from 'through'

const GraphemeSplitter = require('grapheme-splitter')

interface IGraphemeSplitter {
  nextBreak: (string: string, at: number) => number
}

const splitter: IGraphemeSplitter = new GraphemeSplitter()

/**
 * Returns the match offset from the arguments `String#replace` passes a replacer
 * after the match: the captures, the offset, the input string and, for a pattern
 * with named groups, a `groups` object. The offset is the number right before the
 * input string, which is the last string argument.
 */
function replacerOffset (args: unknown[]): number {
  let inputIndex = args.length - 1

  while (inputIndex > 0 && typeof args[inputIndex] !== 'string') {
    inputIndex--
  }

  const offset = args[inputIndex - 1]

  if (typeof offset !== 'number') {
    throw new Error('String#replace did not pass a match offset before the input string')
  }

  return offset
}

/**
 * UTF-8 grapheme aware stream replacer
 * https://github.com/cypress-io/cypress/pull/4984
 */
export function replaceStream (patterns: RegExp | RegExp[], replacements: string | string[], options = { maxTailLength: 100 }) {
  if (!Array.isArray(patterns)) {
    patterns = [patterns]
  }

  if (!Array.isArray(replacements)) {
    replacements = [replacements]
  }

  let tail = ''

  return through(function write (this: InternalStream, chunk) {
    const emitTailUpTo = (index) => {
      this.queue(tail.slice(0, index))
      tail = tail.slice(index)
    }

    chunk = chunk.toString('utf8')

    tail = tail + chunk

    // The end of the replaced text, as it now stands in `tail`. Each pattern runs on
    // what the earlier ones produced, so a replacement before this point moves it.
    // For example, with `/x/g` → `'xx'` then `/<b>/g` → `'<strong>'`, `<b>x` becomes
    // `<strong>xx` and the end moves from 5 to 10.
    let replacementEndIndex = 0

    ;(patterns as RegExp[]).forEach((pattern, i) => {
      const replacement = replacements[i]
      const previousEndIndex = replacementEndIndex
      let lengthChange = 0

      tail = tail.replace(pattern, function replacer (match: string, ...args: unknown[]) {
        const offset = replacerOffset(args)
        const replaced = match.replace(pattern, replacement)

        if (offset + match.length <= previousEndIndex) {
          replacementEndIndex += replaced.length - match.length
        } else {
          replacementEndIndex = offset + lengthChange + replaced.length
        }

        lengthChange += replaced.length - match.length

        return replaced
      })
    })

    // if a replacement did occur, we should emit up to the end of what was replaced
    if (replacementEndIndex) {
      emitTailUpTo(replacementEndIndex)
    }

    // if we're overflowing max chars, emit the overflow at the beginning
    if (tail.length > options.maxTailLength) {
      // the maximum width of a unicode char is 4
      // use grapheme-splitter to find a good breaking point
      const breakableAt = splitter.nextBreak(tail, Math.max(0, tail.length - options.maxTailLength - 4))

      emitTailUpTo(breakableAt)
    }
  }, function end (this: InternalStream) {
    if (tail.length) {
      this.queue(tail)
    }

    this.queue(null)
  })
}
