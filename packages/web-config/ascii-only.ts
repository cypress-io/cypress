import { parse, tokTypes } from 'acorn'
import type { Options, Token } from 'acorn'

// Chromium keeps a script that has any character above U+00FF as UTF-16, at two bytes per
// character, in both its resource cache and V8, so escaping a few such characters halves the
// memory every page that loads the script spends on its source.
const NON_ASCII = /[\u0080-\uffff]/
const NON_ASCII_CHARS = /[\u0080-\uffff]/g
const BACKSLASHES_AND_NON_ASCII = /(\\*)([\u0080-\uffff])/g
const LINE_TERMINATORS = /[\u2028\u2029]/

const unitEscape = (char: string) => `\\u${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`

// `'é'` becomes `'\u00E9'` and `/\é/` becomes `/\u00E9/`: a backslash before the character is an
// identity escape, which the \u escape replaces. An astral character becomes two \u escapes, which a
// u- or v-flag regular expression reads as one code point, as it does the two characters.
const escapeQuoted = (text: string) => {
  return text.replace(BACKSLASHES_AND_NON_ASCII, (match, backslashes: string, char: string) => {
    if (backslashes.length % 2 && LINE_TERMINATORS.test(char)) {
      // a line continuation, which adds nothing to the string's value
      throw new Error(`a line continuation ends in ${unitEscape(char)}`)
    }

    return backslashes.slice(backslashes.length % 2) + unitEscape(char)
  })
}

// `/* © */` becomes `/* \u00A9 */`, and U+2028 or U+2029 becomes a newline, which keeps a block
// comment holding one a line break for semicolon insertion.
const escapeComment = (text: string) => text.replace(NON_ASCII_CHARS, (char) => (LINE_TERMINATORS.test(char) ? '\n' : unitEscape(char)))

// `café` becomes `caf\u00E9`, and an astral character becomes a code point escape, since an
// identifier can't hold a surrogate escape.
const escapeIdentifier = (text: string) => {
  return Array.from(text, (char) => (NON_ASCII.test(char) ? `\\u{${(char.codePointAt(0) ?? 0).toString(16).toUpperCase()}}` : char)).join('')
}

// A no-break space between tokens becomes a space and U+2028 becomes a newline. Nothing else outside
// ASCII can be between tokens.
const escapeWhitespace = (text: string) => {
  return text.replace(NON_ASCII_CHARS, (char) => {
    if (LINE_TERMINATORS.test(char)) {
      return '\n'
    }

    if (/\s/.test(char)) {
      return ' '
    }

    throw new Error(`${unitEscape(char)} is outside every token`)
  })
}

const TOKEN_ESCAPES = new Map([
  [tokTypes.string, escapeQuoted],
  [tokTypes.template, escapeQuoted],
  [tokTypes.regexp, escapeQuoted],
  [tokTypes.name, escapeIdentifier],
  [tokTypes.privateId, escapeIdentifier],
])

const parseOptions = (sourceType: Options['sourceType'], onToken?: (token: Token) => void, onComment?: Options['onComment']): Options => {
  return { ecmaVersion: 'latest', sourceType, allowHashBang: true, onToken, onComment }
}

const ESCAPED_NON_ASCII = /(\\*)\\(?:u([0-9A-Fa-f]{4})|([\u0080-\uffff]))/g

// `\u00E9` and `\é` become `é`, so a pattern and its escaped copy read the same. `\\u00E9` stays as
// it is: its backslash is escaped.
const unescapeNonAscii = (pattern: string) => {
  return pattern.replace(ESCAPED_NON_ASCII, (match, backslashes: string, hex: string | undefined, char: string | undefined) => {
    const code = hex ? parseInt(hex, 16) : char?.charCodeAt(0) ?? 0

    return backslashes.length % 2 || code < 0x80 ? match : backslashes + String.fromCharCode(code)
  })
}

const regExpText = (value: unknown) => {
  if (!value || typeof value !== 'object' || !('pattern' in value) || !('flags' in value)) {
    return ''
  }

  return `/${unescapeNonAscii(String(value.pattern))}/${String(value.flags)}`
}

const describeToken = (token: Token) => {
  const value = 'value' in token ? token.value : undefined

  return `${token.type.label}:${token.type === tokTypes.regexp ? regExpText(value) : String(value)}`
}

type Span = { start: number, end: number }

const isSpan = (value: unknown): value is Span => {
  return !!value && typeof value === 'object' && 'start' in value && typeof value.start === 'number' && 'end' in value && typeof value.end === 'number'
}

// A tagged template's function receives the raw text of each string part as well as its value, and
// escaping changes the raw text. The `${}` expressions between the parts can be escaped.
const taggedTemplateStrings = (node: unknown, found: Span[] = []): Span[] => {
  if (node && typeof node === 'object') {
    if ('type' in node && node.type === 'TaggedTemplateExpression' && 'quasi' in node && node.quasi && typeof node.quasi === 'object' && 'quasis' in node.quasi && Array.isArray(node.quasi.quasis)) {
      found.push(...node.quasi.quasis.filter(isSpan))
    }

    Object.values(node).forEach((child) => taggedTemplateStrings(child, found))
  }

  return found
}

/**
 * Returns `source` with every character above U+007F written as an escape. Values the code computes
 * are unchanged, but source text it reads, such as a regular expression's `source` or a function's
 * `toString()`, shows the escapes. Throws if a character can't be escaped, such as one in a tagged
 * template.
 */
export function toAscii (source: string, sourceType: Options['sourceType'] = 'script'): string {
  if (!NON_ASCII.test(source)) {
    return source
  }

  const ranges: (Span & { escape: (text: string) => string })[] = []
  const tokens: Token[] = []

  const ast = parse(source, parseOptions(sourceType, (token) => {
    tokens.push(token)

    const text = source.slice(token.start, token.end)

    if (!NON_ASCII.test(text)) {
      return
    }

    const escape = TOKEN_ESCAPES.get(token.type)

    if (!escape) {
      throw new Error(`a ${token.type.label} token holds ${JSON.stringify(text)}`)
    }

    ranges.push({ start: token.start, end: token.end, escape })
  }, (block, text, start, end) => {
    if (NON_ASCII.test(text)) {
      ranges.push({ start, end, escape: escapeComment })
    }
  }))

  for (const tagged of taggedTemplateStrings(ast)) {
    if (NON_ASCII.test(source.slice(tagged.start, tagged.end))) {
      throw new Error(`a tagged template holds a character outside ASCII: ${source.slice(tagged.start, Math.min(tagged.end, tagged.start + 80))}`)
    }
  }

  ranges.sort((a, b) => a.start - b.start)

  let escaped = ''
  let index = 0

  for (const { start, end, escape } of ranges) {
    escaped += escapeWhitespace(source.slice(index, start)) + escape(source.slice(start, end))
    index = end
  }

  escaped += escapeWhitespace(source.slice(index))

  const before = tokens.map(describeToken)
  const after: string[] = []

  parse(escaped, parseOptions(sourceType, (token) => after.push(describeToken(token))))

  const changed = before.findIndex((token, i) => token !== after[i])

  if (before.length !== after.length || changed !== -1) {
    throw new Error(`escaping changed the code at token ${changed === -1 ? Math.min(before.length, after.length) : changed}`)
  }

  return escaped
}
