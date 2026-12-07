import { describe, it, expect } from 'vitest'
import { hostAndPort, hostnameFromConnectTarget } from '../../../lib/util/parse'

describe('lib/util/parse', () => {
  describe('#hostAndPort', () => {
    it('reads host and port from a host:port header', () => {
      expect(hostAndPort('/foo', { host: 'localhost:8080' }, 443)).toEqual({ host: 'localhost', port: 8080 })
    })

    it('falls back to the default port when the host header has none', () => {
      expect(hostAndPort('/', { host: 'example.com' }, 443)).toEqual({ host: 'example.com', port: 443 })
    })

    it('parses a host header that is a full http url', () => {
      expect(hostAndPort('/', { host: 'http://example.com:3000' }, 443)).toEqual({ host: 'example.com', port: '3000' })
    })

    it('does not treat an https host header as a url', () => {
      expect(hostAndPort('/', { host: 'https://example.com' }, 443)).toEqual({ host: 'https', port: NaN })
    })

    it('prefers the host and port of a full http request url with a path', () => {
      expect(hostAndPort('http://other.com:8000/path/to?q=1', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: '8000' })
    })

    it('prefers the host of a full http request url without a path', () => {
      expect(hostAndPort('http://other.com', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: null })
    })

    it('prefers the host of a full http request url with only a trailing slash', () => {
      expect(hostAndPort('http://other.com:9000/', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: '9000' })
    })

    it('keeps the host header for a relative request url that contains an http url', () => {
      expect(hostAndPort('/redirect?to=http://other.com/', { host: 'localhost:8080' }, 443)).toEqual({ host: 'localhost', port: 8080 })
    })

    it('keeps the host header for an https request url', () => {
      expect(hostAndPort('https://other.com/path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'localhost', port: 8080 })
    })

    it('matches the http scheme case-sensitively', () => {
      expect(hostAndPort('HTTP://other.com/path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'localhost', port: 8080 })
    })

    it('reads an IPv6 host from a full http request url without its brackets', () => {
      expect(hostAndPort('http://[::1]:8080/path', { host: 'localhost:8080' }, 443)).toEqual({ host: '::1', port: '8080' })
    })

    it('keeps an explicit default port of a full http request url', () => {
      expect(hostAndPort('http://other.com:80/path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: '80' })
      expect(hostAndPort('http://other.com:80', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: '80' })
      expect(hostAndPort('http://other.com:080/path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: '80' })
      expect(hostAndPort('http://other.com:80\\path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: '80' })
    })

    it('keeps an explicit default port of a host header that is a full http url', () => {
      expect(hostAndPort('/', { host: 'http://example.com:80' }, 443)).toEqual({ host: 'example.com', port: '80' })
    })

    it('does not read a port 80 from the credentials or an IPv6 address of a full http request url', () => {
      expect(hostAndPort('http://jane.doe:80@other.com/path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'other.com', port: null })
      expect(hostAndPort('http://[::80]/path', { host: 'localhost:8080' }, 443)).toEqual({ host: '::80', port: null })
    })

    it('keeps the host header for a full http request url that is not a valid url', () => {
      expect(hostAndPort('http://other.com:99999/path', { host: 'localhost:8080' }, 443)).toEqual({ host: 'localhost', port: 8080 })
    })

    it('reads no host from a host header that is not a valid url', () => {
      expect(hostAndPort('/', { host: 'http://other.com:99999' }, 443)).toEqual({ host: '', port: null })
    })
  })

  describe('#hostnameFromConnectTarget', () => {
    it('reads the hostname from a host:port target', () => {
      expect(hostnameFromConnectTarget('www.example.com:443')).toEqual('www.example.com')
    })

    it('reads an IP address target', () => {
      expect(hostnameFromConnectTarget('127.0.0.1:443')).toEqual('127.0.0.1')
    })

    it('reads an IPv6 target without its brackets', () => {
      expect(hostnameFromConnectTarget('[::1]:443')).toEqual('::1')
    })

    it('lowercases the hostname', () => {
      expect(hostnameFromConnectTarget('WWW.Example.com:443')).toEqual('www.example.com')
    })

    it('reads a target with no port', () => {
      expect(hostnameFromConnectTarget('www.example.com')).toEqual('www.example.com')
    })

    // https://github.com/cypress-io/cypress/issues/9220
    it('reads no hostname from a blank target', () => {
      expect(hostnameFromConnectTarget('%20:443')).toEqual('')
    })

    it('reads no hostname from a percent-encoded target', () => {
      expect(hostnameFromConnectTarget('%7Balgolia_application_id%7D-dsn.algolia.net:443')).toEqual('')
    })

    it('reads no hostname from a target with only a port', () => {
      expect(hostnameFromConnectTarget(':443')).toEqual('')
    })

    it('reads no hostname from an empty or missing target', () => {
      expect(hostnameFromConnectTarget('')).toEqual('')
      expect(hostnameFromConnectTarget(undefined)).toEqual('')
    })
  })
})
