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

    it('does not inject into a commented-out <head>', async () => {
      // https://github.com/cypress-io/cypress/issues/33000
      const html = '<html>\n<!-- <head>\n<title>Test</title>\n</head> -->\n</html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      // The comment must survive untouched, with the injection placed in a
      // real <head> after the <html> tag
      expect(result).toContain('<!-- <head>\n<title>Test</title>\n</head> -->')
      expect(result).toContain('<html> <head> <script')
    })

    it('does not treat a commented-out <body> as the injection point', async () => {
      const html = '<html><!-- <body></body> --><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<!-- <body></body> -->')
      expect(result).toContain('</head> <body>')
      expect(result.indexOf('<script')).toBeGreaterThan(result.indexOf('-->'))
    })

    it('ignores an unterminated comment when picking the injection point', async () => {
      const html = '<html><!-- <head></head><body>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<html> <head> <script')
    })

    it('does not inject into a commented-out bootstrap script', async () => {
      const html = '<html><!-- <script data-cy-bootstrap></script> --><head><title>t</title></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      // The commented marker must survive untouched and the injection must
      // land in the real head
      expect(result).toContain('<!-- <script data-cy-bootstrap></script> -->')
      expect(result).toContain('<head> <script')
    })

    it('does not treat <!-- inside a quoted attribute as a comment', async () => {
      const html = '<html><head id="real" data-marker="<!--"><title>t</title></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      // The real head, including its attributes, must be the injection point
      expect(result).toContain('<head id="real" data-marker="<!--"> <script')
      expect(result).not.toContain('<html> <head> <script')
    })

    it('handles abruptly closed comments before the injection point', async () => {
      const html = '<html><!--><head id="real"><title>t</title></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<head id="real"> <script')
    })

    it('handles comments closed with --!> before the injection point', async () => {
      const html = '<html><!-- <head></head> --!><head id="real"><title>t</title></head><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<head id="real"> <script')
    })

    it('ends a comment at the first --> even when a later comment closes with --!>', async () => {
      const html = '<html><!-- a --><head id="real"></head><!-- b --!><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<head id="real"> <script')
    })

    it('still finds the bootstrap script when its own content contains <!--', async () => {
      const html = '<html><head><script data-cy-bootstrap>// <!-- x</script><script>var y</script></head><body><div id="after"></div></body></html>'

      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).toMatch(/^<html><head><script data-cy-bootstrap>(?!\/\/ <!--)[\s\S]*document\.domain[\s\S]*<\/script><script>var y<\/script><\/head><body><div id="after"><\/div><\/body><\/html>$/)
    })

    it('does not treat <!-- inside a script as a comment', async () => {
      const html = '<html><script>var s = "<!--"</script><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result.startsWith('<html><script>var s = "<!--"</script><head> <script')).toBe(true)
    })

    it('does not treat <!-- inside a title as a comment', async () => {
      const html = '<html><title>a <!-- b</title><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result.startsWith('<html><title>a <!-- b</title><head> <script')).toBe(true)
    })

    it('masks a comment that follows a script', async () => {
      const html = '<html><script>var s = 1</script><!-- <body> --><body id="real"></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<!-- <body> --><head> <script')
      expect(result).toContain('</head> <body id="real">')
    })

    // Rescanning to the end of the document for each comment blows the timeout
    it('masks a page with many empty comments in one pass', { timeout: 2000 }, async () => {
      const html = `<html><head></head><body>${'<div><!----></div>'.repeat(20000)}</body></html>`
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result.startsWith('<html><head> <script')).toBe(true)
    })

    it('does not treat a commented-out <html> as the injection point', async () => {
      const html = '<!-- <html> -->\n<html id="real"><body></body></html>'
      const opts = {
        domainName: 'localhost',
        wantsInjection: 'full',
        shouldInjectDocumentDomain: true,
      } as any

      const result = await rewriter.html(html, opts)

      expect(result).toContain('<!-- <html> -->')
      expect(result.indexOf('<script')).toBeGreaterThan(result.indexOf('<html id="real">'))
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
    it('does not inject into a comment inside an SVG title', async () => {
      const html = '<html><svg><title><!-- <body> --></title></svg><body id="real"></body></html>'
      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).toContain('<!-- <body> -->')
      expect(result).toContain('</head> <body id="real">')
    })

    it('does not inject into a comment after a self-closing SVG style tag', async () => {
      const html = '<html><svg><style/></svg><!-- <body> --><body id="real"></body></html>'
      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).toContain('<!-- <body> -->')
      expect(result).toContain('</head> <body id="real">')
    })

    it('masks comments inside MathML foreign content', async () => {
      const html = '<html><math><mi><!-- <body> --></mi></math><body id="real"></body></html>'
      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).toContain('<!-- <body> -->')
      expect(result).toContain('</head> <body id="real">')
    })

    it('parses HTML nested inside SVG foreignObject as HTML again', async () => {
      const html = '<html><svg><foreignObject><script>var marker = "<!--"</script></foreignObject></svg><!-- <body> --><body id="real"></body></html>'
      const result = await rewriter.html(html, bootstrapOpts)

      expect(result).toContain('var marker = "<!--"')
      expect(result).toContain('<!-- <body> -->')
      expect(result).toContain('</head> <body id="real">')
    })
  })
})
