import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createRequire } from 'module'

const requireCjs = createRequire(import.meta.url)
const sutPath = requireCjs.resolve('../../../gulp/tasks/gulpVite')
const childProcessUtilsPath = requireCjs.resolve('../../../gulp/utils/childProcessUtils')

describe('gulpVite', () => {
  describe('viteApp in vite dev mode', () => {
    let readyLine: RegExp

    beforeAll(async () => {
      const spawnUntilMatch = vi.fn<(...args: any[]) => Promise<void>>(() => Promise.resolve())

      delete requireCjs.cache[sutPath]
      // Safe because require() only reads `exports` from a cache entry
      requireCjs.cache[childProcessUtilsPath] = { exports: { spawned: vi.fn(), spawnUntilMatch } } as NodeModule

      const { viteApp } = requireCjs(sutPath)

      const previous = process.env.CYPRESS_INTERNAL_VITE_DEV

      process.env.CYPRESS_INTERNAL_VITE_DEV = '1'

      try {
        await viteApp()
      } finally {
        if (previous === undefined) {
          delete process.env.CYPRESS_INTERNAL_VITE_DEV
        } else {
          process.env.CYPRESS_INTERNAL_VITE_DEV = previous
        }
      }

      readyLine = spawnUntilMatch.mock.calls[0][1].match
    })

    afterAll(() => {
      delete requireCjs.cache[sutPath]
      delete requireCjs.cache[childProcessUtilsPath]
    })

    // Captured from the repo's Vite (8.1.5) by running `vite --port 0 --clearScreen false` against an
    // empty index.html, with the ANSI codes stripped by util.stripVTControlCharacters as spawnUntilMatch does
    it('waits for the ready line vite prints', () => {
      expect('  VITE v8.1.5  ready in 380 ms').toMatch(readyLine)
    })

    // The two lines after the ready line in the same `vite` dev capture, and the first line of `vite build`
    it('does not match other lines vite prints', () => {
      expect('  ➜  Local:   http://localhost:5173/').not.toMatch(readyLine)
      expect('  ➜  Network: use --host to expose').not.toMatch(readyLine)
      expect('vite v8.1.5 building client environment for production...').not.toMatch(readyLine)
    })

    describe('synthetic lines that only follow the ready line format', () => {
      it('accepts a single space before ready', () => {
        expect('VITE v5.4.10 ready in 312 ms').toMatch(readyLine)
      })

      it('accepts single and double digit version parts', () => {
        expect('  VITE v6.0.0  ready in 1200 ms').toMatch(readyLine)
        expect('  VITE v10.12.3  ready in 5 ms').toMatch(readyLine)
      })

      it('rejects a ready line without a version or a duration', () => {
        expect('ready in 380 ms').not.toMatch(readyLine)
        expect('  VITE v  ready in 380 ms').not.toMatch(readyLine)
        expect('  VITE v8.1.5  ready in ms').not.toMatch(readyLine)
      })
    })
  })
})
