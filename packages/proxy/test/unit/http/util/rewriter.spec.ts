import { describe, it, expect } from 'vitest'
import * as rewriter from '../../../../lib/http/util/rewriter'
import type { InjectionOpts, SecurityOpts } from '../../../../lib/http/util/rewriter'

const bootstrapOpts: InjectionOpts & SecurityOpts = {
  url: 'http://localhost:3000/',
  domainName: 'localhost',
  wantsInjection: 'full',
  wantsSecurityRemoved: false,
  simulatedCookies: [],
  shouldInjectDocumentDomain: true,
  modifyObstructiveThirdPartyCode: false,
  modifyObstructiveCode: false,
  removeSRIAttributes: false,
}

describe('http/util/rewriter', () => {
  describe('html', () => {
    it('injects into head by default', async () => {
      const html = '<html><head></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('document.domain')
      expect(result).toContain('<script')
      expect(result).toContain('<head> <script')
    })

    it('injects into developer-provided script tag and adds nonce if missing', async () => {
      const html = '<html><head><script data-cy-bootstrap></script></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
        cspNonce: 'test-nonce-123',
      } as any

      const result = await rewriter.html(html, opts)

      // Should NOT inject a new head script
      expect(result).not.toContain('<head> <script')

      // Should preserve the marker
      expect(result).toContain('data-cy-bootstrap')

      // Should automatically add the nonce
      expect(result).toContain('nonce="test-nonce-123"')

      // Should contain the code
      expect(result).toContain('document.domain')
    })

    it('preserves existing attributes on developer-provided script tag', async () => {
      const html = '<html><head><script data-cy-bootstrap id="cy-bootstrap" nonce="existing"></script></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
        cspNonce: 'new-nonce',
      } as any

      const result = await rewriter.html(html, opts)

      // Should check that it uses the existing nonce and doesn't double up
      // Current implementation checks !includes('nonce='), so it respects existing
      expect(result).toContain('nonce="existing"')
      expect(result).not.toContain('nonce="new-nonce"')

      expect(result).toContain('id="cy-bootstrap"')
    })

    it('keeps finding the bootstrap script when data-cy-bootstrap follows other attributes', async () => {
      const html = '<html><head><script type="module" data-cy-bootstrap></script></head><body></body></html>'
      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).not.toContain('<head> <script')
      expect(result).toContain('<script type="module" data-cy-bootstrap>')
      expect(result).toContain('document.domain')
    })

    it.each([
      ['an attribute whose name ends in data-cy-bootstrap', '<script nodata-cy-bootstrap></script>'],
      ['an attribute whose name starts with data-cy-bootstrap', '<script data-cy-bootstrapped></script>'],
    ])('keeps ignoring a script tag with %s', async (_name, script) => {
      const result = await rewriter.html(`<html><head>${script}</head><body></body></html>`, bootstrapOpts)

      expect(result).toContain('<head> <script')
      expect(result).toContain(script)
    })

    it('keeps ignoring a tag named scriptdata-cy-bootstrap', async () => {
      const html = '<html><head><scriptdata-cy-bootstrap></scriptdata-cy-bootstrap></head><body></body></html>'
      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).toContain('<head> <script')
    })
  })
})
