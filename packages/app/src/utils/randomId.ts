const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
const ID_LENGTH = 21

/**
 * Returns a 21-character URL-safe random id, such as `V1StGXR8_Z5jdHi6B-myT`.
 *
 * Uses `crypto.getRandomValues` rather than `crypto.randomUUID`: the app's top
 * frame is served from the AUT's origin, which can be plain http on a
 * non-localhost host, and `randomUUID` only exists in secure contexts.
 * `& 63` maps each byte onto the 64-character alphabet without modulo bias,
 * since 256 is a multiple of 64.
 */
export function randomId (): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH))
  let id = ''

  for (const byte of bytes) {
    id += ALPHABET[byte & 63]
  }

  return id
}
