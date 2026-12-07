/**
 * This file contains test code from the `replacestream` library
 * (https://github.com/eugeneware/replacestream), to which the following license applies:
 *
 * Copyright (c) 2014, Eugene Ware
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright
 *   notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *   notice, this list of conditions and the following disclaimer in the
 *   documentation and/or other materials provided with the distribution.
 * 3. Neither the name of Eugene Ware nor the names of its contributors
 *   may be used to endorse or promote products derived from this software
 *   without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY EUGENE WARE ''AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL EUGENE WARE BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 * SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
import { describe, expect, it } from 'vitest'
import { concatStream } from '@packages/network'
import { PassThrough } from 'stream'
import { replaceStream } from '../../../../lib/http/util/replace_stream'

const script = [
  '<script type="text/javascript">',
  'console.log(\'hello\');',
  'document.addEventListener("DOMContentLoaded", function () {',
  '  document.body.style.backgroundColor = "red";',
  '});',
  '</script>',
].join('\n')

describe('lib/util/replace_stream', function () {
  it('replaces across chunk boundaries', function () {
    return new Promise<void>((resolve) => {
      const ct = concatStream((body) => {
        expect(body).toEqual('replaced')

        resolve()
      })

      const pt = new PassThrough()

      const rs = replaceStream(/foobar/, 'replaced')

      pt.pipe(rs).pipe(ct)
      pt.write('foo')
      pt.write('bar')

      return pt.end()
    })
  })

  const replaceChunks = (chunks: string[], patterns: RegExp | RegExp[], replacements: string | string[]) => {
    return new Promise<string>((resolve) => {
      const rs = replaceStream(patterns, replacements)

      rs.pipe(concatStream({ encoding: 'string' }, resolve))

      chunks.forEach((chunk) => rs.write(chunk))
      rs.end()
    })
  }

  // Text held back after a chunk is matched again with the next one, so emitting
  // short of the replacement rewrites it a second time.
  it('emits up to the end of the expanded replacement, not the template', async function () {
    const body = await replaceChunks(['if (window.top', ') run()'], /(window\.top)/g, '$1 || $1')

    expect(body).toEqual('if (window.top || window.top) run()')
  })

  it('emits up to the end of a replacement that a later pattern moved by growing the text before it', async function () {
    const body = await replaceChunks(['<b>x', '</b>'], [/x/g, /<b>/g], ['xx', '<strong>'])

    expect(body).toEqual('<strong>xx</b>')
  })

  it('emits up to the end of a replacement that a later pattern moved by shrinking the text before it', async function () {
    const body = await replaceChunks(['<base target="_top">x tw', 'o'], [/x/g, /two/g, / target="_top"/g], ['y', '2', ''])

    expect(body).toEqual('<base>y 2')
  })

  it('emits up to the end of a replacement from a pattern with named capture groups', async function () {
    const body = await replaceChunks(['if (window.top', ') run()'], /(?<frame>window\.top)/g, '$<frame> || $<frame>')

    expect(body).toEqual('if (window.top || window.top) run()')
  })

  // test suite from the library this was meant to replace
  // minus tests for extra features that Cypress's implementation doesn't need
  // https://github.com/eugeneware/replacestream/blob/master/test/replace.js
  describe('original `replacestream` tests', function () {
    it('should be able to replace within a chunk', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining(script))
          resolve()
        }))

        replace.end([
          '<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </head>',
          ' <body>',
          '   <h1>Head</h1>',
          ' </body>',
          '</html>',
        ].join('\n'))
      })
    })

    it('should be able to replace between chunks', function () {
      const haystacks = [
        ['<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </he'].join('\n'),
        ['ad>',
          ' <body>',
          '   <h1>Head</h1>',
          ' </body>',
          '</html>'].join('\n'),
      ]

      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining(script))
          resolve()
        }))

        haystacks.forEach(function (haystack) {
          replace.write(haystack)
        })

        replace.end()
      })
    })

    it('should be able to handle no matches', function () {
      const haystacks = [
        ['<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </de'].join('\n'),
        ['ad>',
          ' <body>',
          '   <h1>Head</h1>',
          ' </body>',
          '</html>'].join('\n'),
      ]

      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.not.stringContaining(script))
          resolve()
        }))

        haystacks.forEach(function (haystack) {
          replace.write(haystack)
        })

        replace.end()
      })
    })

    it('should be able to handle dangling tails', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining('</he'))
          resolve()
        }))

        replace.end([
          '<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </he',
        ].join('\n'))
      })
    })

    it('should replace characters specified and not modify partial matches', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/ab/, 'Z')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'Z',
            'a',
            'a',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'a',
          'b',
        ].join('\n'))
      })
    })

    it('should handle partial matches between complete matches', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/ab/g, 'Z')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'Z',
            'a',
            'Z',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'ab',
          'b',
        ].join('\n'))
      })
    })

    it('should only replace characters specified', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/ab/, 'Z')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'Z',
            'a',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'b',
        ].join('\n'))
      })
    })

    it('should be able to use a replace function', function () {
      return new Promise<void>((resolve) => {
        const haystacks = [
          ['<!DOCTYPE html>',
            '<html>',
            ' <head>',
            '   <title>Test</title>',
            ' </he'].join('\n'),
          ['ad>',
            ' <body>',
            '   <h1>Head</h1>',
            ' </body>',
            '</html>'].join('\n'),
        ]

        // @ts-expect-error - replace function is not typed
        const replace = replaceStream(/<\/head>/, function (match: string) {
          expect(match).toEqual('</head>')

          return `${script}</head>`
        })

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining(script))
          resolve()
        }))

        haystacks.forEach(function (haystack) {
          replace.write(haystack)
        })

        replace.end()
      })
    })

    it('should be able to replace within a chunk using regex', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining(script))
          resolve()
        }))

        replace.end([
          '<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </head>',
          ' <body>',
          '   <h1>Head</h1>',
          ' </body>',
          '</html>',
        ].join('\n'))
      })
    })

    it('should be able to replace between chunks using regex', function () {
      return new Promise<void>((resolve) => {
        const haystacks = [
          ['<!DOCTYPE html>',
            '<html>',
            ' <head>',
            '   <title>Test</title>',
            ' </head>',
            ' <body>',
            '   <h1>I love feeeee'].join('\n'),
          ['eeeeeeeeeed</h1>',
            ' </body>',
            '</html>'].join('\n'),
        ]

        const replace = replaceStream(/fe+d/, 'foooooooood')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining('foooooooood'))
          resolve()
        }))

        haystacks.forEach(function (haystack) {
          replace.write(haystack)
        })

        replace.end()
      })
    })

    it('should be able to handle no matches using regex', function () {
      return new Promise<void>((resolve) => {
        const haystacks = [
          ['<!DOCTYPE html>',
            '<html>',
            ' <head>',
            '   <title>Test</title>',
            ' </de'].join('\n'),
          ['ad>',
            ' <body>',
            '   <h1>Head</h1>',
            ' </body>',
            '</html>'].join('\n'),
        ]

        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.not.stringContaining(script))
          resolve()
        }))

        haystacks.forEach(function (haystack) {
          replace.write(haystack)
        })

        replace.end()
      })
    })

    it('should be able to handle dangling tails using regex', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/head>/, `${script}</head>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining('</he'))
          resolve()
        }))

        replace.end([
          '<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </he',
        ].join('\n'))
      })
    })

    it('should be able to handle multiple searches and replaces using regex',
      function () {
        const haystacks = [
          ['<!DOCTYPE html>',
            '<html>',
            ' <head>',
            '   <title>Test</title>',
            ' </head>',
            ' <body>',
            ' <p> Hello 1</p>',
            ' <p> Hello 2</'].join('\n'),
          ['p>',
            ' <p> Hello 3</p>',
            ' <p> Hello 4</p>',
            ' <p> Hello 5</p>',
            ' </body>',
            '</html>'].join('\n'),
        ]

        return new Promise<void>((resolve) => {
          const replace = replaceStream(/<\/p>/g, ', world</p>')

          replace.pipe(concatStream({ encoding: 'string' }, function (data) {
            const expected = [
              '<!DOCTYPE html>',
              '<html>',
              ' <head>',
              '   <title>Test</title>',
              ' </head>',
              ' <body>',
              ' <p> Hello 1, world</p>',
              ' <p> Hello 2, world</p>',
              ' <p> Hello 3, world</p>',
              ' <p> Hello 4, world</p>',
              ' <p> Hello 5, world</p>',
              ' </body>',
              '</html>',
            ].join('\n')

            expect(data).toEqual(expected)
            resolve()
          }))

          haystacks.forEach(function (haystack) {
            replace.write(haystack)
          })

          replace.end()
        })
      })

    it('should be possible to specify the regexp flags when using a regex',
      function () {
        const haystacks = [
          ['<!DOCTYPE html>',
            '<html>',
            ' <head>',
            '   <title>Test</title>',
            ' </head>',
            ' <body>',
            ' <P> Hello 1</P>',
            ' <P> Hello 2</'].join('\n'),
          ['P>',
            ' <P> Hello 3</P>',
            ' <p> Hello 4</p>',
            ' <p> Hello 5</p>',
            ' </body>',
            '</html>'].join('\n'),
        ]

        return new Promise<void>((resolve) => {
          const replace = replaceStream(/<\/P>/g, ', world</P>')

          replace.pipe(concatStream({ encoding: 'string' }, function (data) {
            const expected = [
              '<!DOCTYPE html>',
              '<html>',
              ' <head>',
              '   <title>Test</title>',
              ' </head>',
              ' <body>',
              ' <P> Hello 1, world</P>',
              ' <P> Hello 2, world</P>',
              ' <P> Hello 3, world</P>',
              ' <p> Hello 4</p>',
              ' <p> Hello 5</p>',
              ' </body>',
              '</html>',
            ].join('\n')

            expect(data).toEqual(expected)
            resolve()
          }))

          haystacks.forEach(function (haystack) {
            replace.write(haystack)
          })

          replace.end()
        })
      })

    it('should replace characters specified and not modify partial matches using regex', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/ab/, 'Z')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'Z',
            'a',
            'a',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'a',
          'b',
        ].join('\n'))
      })
    })

    it('should handle partial matches between complete matches using regex', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/ab/g, 'Z')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'Z',
            'a',
            'Z',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'ab',
          'b',
        ].join('\n'))
      })
    })

    it('should only replace characters specified using regex', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/ab/, 'Z')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'Z',
            'a',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'b',
        ].join('\n'))
      })
    })

    it('should be able to change each replacement value with a function using regex',
      function () {
        const haystacks = [
          ['<!DOCTYPE html>',
            '<html>',
            ' <head>',
            '   <title>Test</title>',
            ' </head>',
            ' <body>',
            ' <p> Hello 1</p>',
            ' <p> Hello 2</'].join('\n'),
          ['p>',
            ' <p> Hello 3</p>',
            ' <p> Hello 4</p>',
            ' <p> Hello 5</p>',
            ' </body>',
            '</html>'].join('\n'),
        ]

        return new Promise<void>((resolve) => {
          const greetings = ['Hi', 'Hey', 'Gday', 'Bonjour', 'Greetings']

          const replace = replaceStream(/Hello/g, greetings.shift.bind(greetings))

          replace.pipe(concatStream({ encoding: 'string' }, function (data) {
            const expected = [
              '<!DOCTYPE html>',
              '<html>',
              ' <head>',
              '   <title>Test</title>',
              ' </head>',
              ' <body>',
              ' <p> Hi 1</p>',
              ' <p> Hey 2</p>',
              ' <p> Gday 3</p>',
              ' <p> Bonjour 4</p>',
              ' <p> Greetings 5</p>',
              ' </body>',
              '</html>',
            ].join('\n')

            expect(data).toEqual(expected)
            resolve()
          }))

          haystacks.forEach(function (haystack) {
            replace.write(haystack)
          })

          replace.end()
        })
      })

    it('should be able to replace captures using $1 notation', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/(a)(b)/g, 'this is $1 and this is $2 and this is again $1')

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          const expected = [
            'this is a and this is b and this is again a',
            'a',
            'this is a and this is b and this is again a',
            'b',
          ].join('\n')

          expect(data).toEqual(expected)
          resolve()
        }))

        replace.end([
          'ab',
          'a',
          'ab',
          'b',
        ].join('\n'))
      })
    })

    it('should be able to replace when the match is a tail using a regex', function () {
      return new Promise<void>((resolve) => {
        const replace = replaceStream(/<\/html>/g, `${script}</html>`)

        replace.pipe(concatStream({ encoding: 'string' }, function (data) {
          expect(data).toEqual(expect.stringContaining(script))
          resolve()
        }))

        replace.end([
          '<!DOCTYPE html>',
          '<html>',
          ' <head>',
          '   <title>Test</title>',
          ' </head>',
          ' <body>',
          '   <h1>Head</h1>',
          ' </body>',
          '</html>',
        ].join('\n'))
      })
    })
  })
})
