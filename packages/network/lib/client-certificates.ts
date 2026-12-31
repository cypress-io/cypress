import type { Url } from 'url'
import { URL } from 'url'
import debugModule from 'debug'
import minimatch from 'minimatch'
import fs from 'fs-extra'
import path from 'path'
import { X509Certificate, createPrivateKey } from 'crypto'
import tls from 'tls'

const debug = debugModule('cypress:network:client-certificates')

export class ParsedUrl {
  constructor (url: string) {
    if (url === '*' || url === 'https://*') {
      this.host = '*'
      this.path = undefined
      this.port = undefined
    } else {
      const parsed = new URL(url)

      this.host = parsed.hostname
      this.port = !parsed.port ? undefined : parseInt(parsed.port)
      if (parsed.pathname.length === 0 || parsed.pathname === '/') {
        this.path = undefined
      } else if (
        parsed.pathname.length > 0 &&
        !parsed.pathname.endsWith('/') &&
        !parsed.pathname.endsWith('*')
      ) {
        this.path = `${parsed.pathname}/`
      } else {
        this.path = parsed.pathname
      }
    }

    this.hostMatcher = new minimatch.Minimatch(this.host)
    this.pathMatcher = new minimatch.Minimatch(this.path ?? '')
  }

  path: string | undefined
  host: string
  port: number | undefined
  hostMatcher: minimatch.IMinimatch
  pathMatcher: minimatch.IMinimatch
}

export class UrlMatcher {
  static buildMatcherRule (url: string): ParsedUrl {
    return new ParsedUrl(url)
  }

  static matchUrl (hostname: string | undefined | null, path: string | undefined | null, port: number | undefined | null, rule: ParsedUrl | undefined): boolean {
    if (!hostname || !rule) {
      return false
    }

    let ret = rule.hostMatcher.match(hostname)

    if (ret && rule.port) {
      ret = rule.port === port
    }

    if (ret && rule.path) {
      ret = rule.pathMatcher.match(path ?? '')
    }

    return ret
  }
}

/**
 * Defines the certificates that should be used for the specified URL
 */
export class UrlClientCertificates {
  constructor (url: string) {
    this.url = url
    this.pathnameLength = new URL(url).pathname.length
    this.clientCertificates = new ClientCertificates()
  }

  clientCertificates: ClientCertificates
  url: string
  pathnameLength: number
  matchRule: ParsedUrl | undefined
}

/**
 * Client certificates; this is in a data structure that is compatible with the NodeJS TLS API described
 * at https://nodejs.org/api/tls.html#tls_tls_createsecurecontext_options
 */
export class ClientCertificates {
  ca: Buffer[] = []
  cert: Buffer[] = []
  key: PemKey[] = []
  pfx: PfxCertificate[] = []
}

export class PemKey {
  constructor (pem: Buffer, passphrase: string | undefined) {
    this.pem = pem
    this.passphrase = passphrase
  }

  pem: Buffer
  passphrase: string | undefined
}

export class PfxCertificate {
  constructor (buf: Buffer, passphrase: string | undefined) {
    this.buf = buf
    this.passphrase = passphrase
  }

  buf: Buffer
  passphrase: string | undefined
}

export class ClientCertificateStore {
  private _urlClientCertificates: UrlClientCertificates[] = []

  addClientCertificatesForUrl (cert: UrlClientCertificates) {
    debug(
      'ClientCertificateStore::addClientCertificatesForUrl: "%s"',
      cert.url,
    )

    const existing = this._urlClientCertificates.find((x) => x.url === cert.url)

    if (existing) {
      throw new Error(`ClientCertificateStore::addClientCertificatesForUrl: Url ${cert.url} already in store`)
    }

    cert.matchRule = UrlMatcher.buildMatcherRule(cert.url)
    this._urlClientCertificates.push(cert)
  }

  getClientCertificateAgentOptionsForUrl (requestUrl: Url): ClientCertificates | null {
    if (this._urlClientCertificates.length === 0) {
      return null
    }

    const port = !requestUrl.port ? undefined : parseInt(requestUrl.port)
    const matchingCerts = this._urlClientCertificates.filter((cert) => {
      return UrlMatcher.matchUrl(requestUrl.hostname, requestUrl.path, port, cert.matchRule)
    })

    if (matchingCerts.length === 0) {
      debug(`not using client certificate(s) for url '${requestUrl.href}'`)

      return null
    }

    // the longest matching path is the most specific rule, so it wins
    matchingCerts.sort((a, b) => b.pathnameLength - a.pathnameLength)

    debug(`using client certificate(s) for url '${requestUrl.href}'`)

    return matchingCerts[0].clientCertificates
  }

  /**
   * Material for one configured URL, matched exactly.
   *
   * Distinct from the per-request lookup above, which applies the matcher rules. A caller
   * that already holds a configured URL must not round-trip it through those rules: a
   * path-scoped entry does not match its own URL once `ParsedUrl` has normalized the path,
   * and the entry would be silently dropped.
   */
  getClientCertificatesForConfiguredUrl (url: string): ClientCertificates | null {
    return this._urlClientCertificates.find((x) => x.url === url)?.clientCertificates ?? null
  }

  getCertCount (): number {
    return this._urlClientCertificates.length
  }

  clear (): void {
    this._urlClientCertificates = []
  }
}

export const clientCertificateStoreSingleton = new ClientCertificateStore()

let latestLoad = 0

/**
 * Load and parse the client certificate configuration.  The structure and content of this
 * has already been validated; this function reads cert content from file and adds it to the
 * network ClientCertificateStore
 * @param config
 */

type Config = {
  // Relative certificate paths resolve against this, not the cwd, which can
  // change while a load is waiting on its reads
  projectRoot: string
  // optional exactly where the public `ClientCertificate` type is: an entry supplies PEM
  // or PFX, not both, and the loader below guards each field
  clientCertificates?: Array<{
    url: string
    ca?: string[]
    certs: Array<{
      cert?: string
      key?: string
      passphrase?: string
      pfx?: string
    }>
  }>
}

export async function loadClientCertificateConfig (config: Config) {
  const { clientCertificates, projectRoot } = config
  const load = ++latestLoad

  let index = 0
  const loaded: UrlClientCertificates[] = []
  // Rejects a URL listed twice while `index` still names the entry that repeats it
  const staging = new ClientCertificateStore()

  try {
    // The basic validation of the certificate configuration has already been done by this point
    // within the 'isValidClientCertificatesSet' function within packages/config/src/validation.js
    if (clientCertificates) {
      for (const item of clientCertificates) {
        debug(`loading client cert at index ${index}`)

        const urlClientCertificates = new UrlClientCertificates(item.url)

        if (item.ca) {
          for (const ca of item.ca) {
            if (ca) {
              debug(`loading CA cert from '${ca}'`)
              const caRaw = await loadBinaryFromFile(projectRoot, ca)

              try {
                // construct to validate; throws on malformed PEM

                new X509Certificate(caRaw)
              } catch (error: any) {
                throw new Error(`Cannot parse CA cert: ${error.message}`, { cause: error })
              }

              urlClientCertificates.clientCertificates.ca.push(caRaw)
            }
          }
        }

        if (!item.certs || item.certs.length === 0) {
          throw new Error('Either PEM or PFX must be supplied')
        }

        for (const cert of item.certs) {
          if (!cert || (!cert.cert && !cert.pfx)) {
            throw new Error('Either PEM or PFX must be supplied')
          }

          if (cert.cert) {
            if (!cert.key) {
              throw new Error(`No PEM key defined for cert: ${cert.cert}`)
            }

            debug(
              `loading PEM cert information from '${JSON.stringify(cert)}'`,
            )

            debug(`loading PEM cert from '${cert.cert}'`)
            const pemRaw = await loadBinaryFromFile(projectRoot, cert.cert)

            try {
              new X509Certificate(pemRaw)
            } catch (error: any) {
              throw new Error(`Cannot parse PEM cert: ${error.message}`, { cause: error })
            }

            urlClientCertificates.clientCertificates.cert.push(pemRaw)

            let passphrase: string | undefined = undefined

            if (cert.passphrase) {
              debug(`loading PEM passphrase from '${cert.passphrase}'`)
              passphrase = await loadTextFromFile(projectRoot, cert.passphrase)
            }

            debug(`loading PEM key from '${cert.key}'`)
            const pemKeyRaw = await loadBinaryFromFile(projectRoot, cert.key)

            try {
              createPrivateKey({ key: pemKeyRaw, passphrase })
            } catch (error: any) {
              // OpenSSL 3 may surface a wrong passphrase as either ERR_OSSL_BAD_DECRYPT (cipher
              // padding/MAC check fails) or "DECODER routines::unsupported" (decrypted bytes are
              // garbage the DER decoder can't classify). Which one fires is data-dependent, so
              // also treat the DECODER error as a passphrase failure — but only when the key
              // actually looks like an encrypted PEM, to avoid masking a genuinely malformed key.
              const isBadDecrypt = error.code === 'ERR_OSSL_BAD_DECRYPT'
                || (typeof error.message === 'string'
                  && error.message.includes('DECODER routines::unsupported')
                  && isEncryptedPemKey(pemKeyRaw))

              if (passphrase && isBadDecrypt) {
                throw new Error(
                  `Cannot decrypt PEM key with supplied passphrase (check the passphrase file content and that it doesn't have unexpected whitespace at the end)`,
                  { cause: error },
                )
              }

              throw new Error(`Cannot parse PEM key: ${error.message}`, { cause: error })
            }

            urlClientCertificates.clientCertificates.key.push(
              new PemKey(pemKeyRaw, passphrase),
            )

            debug(
              `loaded client PEM certificate for url: ${urlClientCertificates.url}`,
            )
          }

          if (cert.pfx) {
            debug(
              `loading PFX cert information from '${JSON.stringify(cert)}'`,
            )

            let passphrase: string | undefined = undefined

            if (cert.passphrase) {
              debug(`loading PFX passphrase from '${cert.passphrase}'`)
              passphrase = await loadTextFromFile(projectRoot, cert.passphrase)
            }

            debug(`loading PFX cert from '${cert.pfx}'`)
            const pfxRaw = await loadBinaryFromFile(projectRoot, cert.pfx)

            loadPfx(pfxRaw, passphrase)

            urlClientCertificates.clientCertificates.pfx.push(
              new PfxCertificate(pfxRaw, passphrase),
            )

            debug(
              `loaded client PFX certificate for url: ${urlClientCertificates.url}`,
            )
          }
        }

        staging.addClientCertificatesForUrl(urlClientCertificates)
        loaded.push(urlClientCertificates)
        index++
      }
    }

    // The reads above yield, so a later call can start before this one ends. Only
    // the latest call changes the shared store, and only in one synchronous step,
    // so readers never see it emptied mid-load or overwritten by an older config.
    if (load !== latestLoad) {
      debug('client certificate load superseded by a later load, leaving the store unchanged')

      return
    }

    clientCertificateStoreSingleton.clear()
    loaded.forEach((urlClientCertificates) => clientCertificateStoreSingleton.addClientCertificatesForUrl(urlClientCertificates))

    debug(
      `loaded client certificates for ${clientCertificateStoreSingleton.getCertCount()} URL(s)`,
    )
  } catch (e: any) {
    debug(
      `Failed to load client certificate for clientCertificates[${index}]: ${e.message} ${e.stack}`,
    )

    if (load === latestLoad) {
      clientCertificateStoreSingleton.clear()
    }

    throw new Error(
      `Failed to load client certificates for clientCertificates[${index}]: ${e.message}.  For more debug details run Cypress with DEBUG=cypress:server:client-certificates*`,
      { cause: e },
    )
  }
}

function loadBinaryFromFile (projectRoot: string, filepath: string): Promise<Buffer> {
  const resolved = path.resolve(projectRoot, filepath)

  debug(`loadCertificateFile: ${resolved}`)

  return fs.promises.readFile(resolved)
}

function isEncryptedPemKey (pem: Buffer): boolean {
  const text = pem.toString('utf8')

  // PKCS#8 encrypted (`-----BEGIN ENCRYPTED PRIVATE KEY-----`) or a traditional PEM that
  // declares `Proc-Type: 4,ENCRYPTED` in its headers.
  return /-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(text)
    || /Proc-Type:\s*4,ENCRYPTED/i.test(text)
}

function loadTextFromFile (projectRoot: string, filepath: string): Promise<string> {
  const resolved = path.resolve(projectRoot, filepath)

  debug(`loadPassphraseFile: ${resolved}`)

  return fs.promises.readFile(resolved, 'utf8')
}

function loadPfx (pfx: Buffer, passphrase: string | undefined): void {
  try {
    tls.createSecureContext({ pfx, passphrase })
  } catch (e: any) {
    debug(`loadPfx fail: ${e.message} ${e.stack}`)
    throw new Error(`Unable to load PFX file: ${e.message}`, { cause: e })
  }
}
