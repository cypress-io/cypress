import { afterEach, assert, describe, it, expect, vi } from 'vitest'
import * as jose from 'jose'
import crypto from 'crypto'
import * as encryption from '../../../lib/cloud/encryption'

const TEST_BODY = {
  test: 'string',
  array: [
    {
      a: 1,
    },
    {
      a: 2,
    },
    {
      a: 3,
    },
  ],
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
})

describe('encryption', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Cypress Cloud decodes every field of the JWE. The header and iv are pinned
  // to known values, and the iv is `Tg+yPHoN/yu1fneX` in standard base64, so it
  // also covers the `-` and `_` alphabet. Passing a secret key leaves the iv as
  // the only randomBytes call. The ciphertext and tag depend on zlib's output,
  // so each is compared with its own bytes re-encoded by hand.
  it('encodes each JWE field as unpadded base64url', async () => {
    vi.spyOn(crypto, 'randomBytes').mockImplementationOnce(() => Buffer.from('4e0fb23c7a0dff2bb57e7797', 'hex'))

    const { jwe } = await encryption.encryptRequest({
      body: TEST_BODY,
    }, {
      publicKey,
      secretKey: crypto.createSecretKey(Buffer.from('0c70d4ded32be0ec4fba9ed6916ee7a76b994fd5aea0bf46216e1a207c6c0ba5', 'hex')),
    })

    expect(jwe.protected).toBe('eyJhbGciOiJSU0EtT0FFUCIsImVuYyI6IkEyNTZHQ00iLCJ6aXAiOiJERUYifQ')
    expect(jwe.iv).toBe('Tg-yPHoN_yu1fneX')

    const toUnpaddedBase64url = (bytes: Buffer) => bytes.toString('base64').replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')

    expect(jwe.ciphertext).toBe(toUnpaddedBase64url(Buffer.from(jwe.ciphertext, 'base64url')))
    expect(jwe.tag).toBe(toUnpaddedBase64url(Buffer.from(jwe.tag, 'base64url')))
    // RSA-OAEP padding is random, so the wrapped key changes on every call.
    // 256 bytes encode to 342 characters once the `==` padding is dropped.
    expect(jwe.recipients[0].encrypted_key).toMatch(/^[\w-]{342}$/)
  })

  it('encrypts payloads with encryptRequest', async () => {
    const { jwe, secretKey } = await encryption.encryptRequest({
      body: TEST_BODY,
    }, { publicKey })

    const { plaintext } = await jose.generalDecrypt(jwe, privateKey)

    expect(JSON.parse(new TextDecoder().decode(plaintext))).toStrictEqual(TEST_BODY)

    const [{ encrypted_key: encryptedKey }] = jwe.recipients

    assert(encryptedKey)

    const unwrappedKey = crypto.privateDecrypt(privateKey, Buffer.from(encryptedKey, 'base64'))

    expect(
      unwrappedKey.toString('base64'),
    ).toStrictEqual(secretKey.export().toString('base64'))
  })

  it('is possible to use the secretKey to decrypt future responses', async () => {
    const { jwe, secretKey } = await encryption.encryptRequest({
      body: TEST_BODY,
    }, { publicKey })

    const RESPONSE_BODY = { runId: 123 }

    const [{ encrypted_key: encryptedKey }] = jwe.recipients

    assert(encryptedKey)

    const unwrappedKey = crypto.privateDecrypt(privateKey, Buffer.from(encryptedKey, 'base64'))
    const unwrappedSecretKey = crypto.createSecretKey(unwrappedKey)

    const enc = new jose.GeneralEncrypt(
      Buffer.from(JSON.stringify(RESPONSE_BODY)),
    )

    enc.setProtectedHeader({ alg: 'A256GCMKW', enc: 'A256GCM', zip: 'DEF' }).addRecipient(unwrappedSecretKey)

    const jweResponse = await enc.encrypt()
    const roundtripResponse = await encryption.decryptResponse(jweResponse, secretKey)

    expect(roundtripResponse).toStrictEqual(RESPONSE_BODY)
  })

  // Regression: jose's default inflateRaw caps decompressed payloads at ~250KB,
  // which caused large cy.prompt /plan responses to fail with
  // "DecryptionError: decryption operation failed". decryptResponse must pass
  // DecryptOptions with a higher maxOutputLength to match the server-side limit.
  it('decrypts response payloads larger than the jose default inflate limit', async () => {
    const { jwe, secretKey } = await encryption.encryptRequest({
      body: TEST_BODY,
    }, { publicKey })

    const [{ encrypted_key: encryptedKey }] = jwe.recipients

    assert(encryptedKey)

    const unwrappedKey = crypto.privateDecrypt(privateKey, Buffer.from(encryptedKey, 'base64'))
    const unwrappedSecretKey = crypto.createSecretKey(unwrappedKey)

    // Build a payload whose uncompressed JSON is larger than jose's ~250KB
    // default but still well within our 5MB ceiling. Use random bytes per entry
    // so the DEFLATE layer can't trivially compress it away.
    const LARGE_RESPONSE = {
      items: Array.from({ length: 800 }, (_, i) => {
        return {
          id: i,
          xpath: `//body/div[${i}]`,
          innerText: crypto.randomBytes(256).toString('hex'),
        }
      }),
    }

    expect(JSON.stringify(LARGE_RESPONSE).length).toBeGreaterThan(400 * 1024)

    const enc = new jose.GeneralEncrypt(
      Buffer.from(JSON.stringify(LARGE_RESPONSE)),
    )

    enc.setProtectedHeader({ alg: 'A256GCMKW', enc: 'A256GCM', zip: 'DEF' }).addRecipient(unwrappedSecretKey)

    const jweResponse = await enc.encrypt()
    const roundtripResponse = await encryption.decryptResponse(jweResponse, secretKey)

    expect(roundtripResponse).toStrictEqual(LARGE_RESPONSE)
  })
})
