import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { createRequire } from 'module'

const requireCjs = createRequire(import.meta.url)
const sutPath = requireCjs.resolve('../../../gulp/tasks/gulpRegistry')
const gulpPath = requireCjs.resolve('gulp', { paths: [sutPath] })

describe('gulpRegistry', () => {
  const originalTask = vi.fn((..._args: unknown[]) => 'registered')
  const gulp = { task: originalTask }
  let pause: ReturnType<typeof vi.spyOn>

  beforeAll(() => {
    // Loading the module resumes stdin and installs exit and signal handlers
    // that call process.exit, none of which belong in a test worker
    vi.spyOn(process.stdin, 'resume').mockImplementation(() => process.stdin)
    vi.spyOn(process, 'on').mockImplementation(() => process)

    delete requireCjs.cache[sutPath]
    // Safe because require() only reads `exports` from a cache entry
    requireCjs.cache[gulpPath] = { exports: gulp } as NodeModule

    requireCjs(sutPath)

    vi.mocked(process.on).mockRestore()
  })

  afterAll(() => {
    delete requireCjs.cache[sutPath]
    delete requireCjs.cache[gulpPath]
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    originalTask.mockClear()
    pause?.mockRestore()
    pause = vi.spyOn(process.stdin, 'pause').mockImplementation(() => process.stdin)
  })

  it('replaces gulp.task', () => {
    expect(gulp.task).not.toBe(originalTask)
  })

  it('passes a named task and its `this` to the original gulp.task and returns its result', () => {
    const buildApp = () => {}

    expect(gulp.task('buildApp', buildApp)).toBe('registered')

    expect(originalTask.mock.calls).toEqual([['buildApp', buildApp]])
    expect(originalTask.mock.contexts).toEqual([gulp])
    expect(pause).not.toHaveBeenCalled()
  })

  it('pauses stdin for a task registered from its function alone, so gulp can exit after it', () => {
    const makePathMap = () => {}

    gulp.task(makePathMap)

    expect(originalTask.mock.calls).toEqual([[makePathMap]])
    expect(pause).toHaveBeenCalledOnce()
  })

  it('does not pause stdin when looking a task up by name', () => {
    gulp.task('buildApp')

    expect(originalTask.mock.calls).toEqual([['buildApp']])
    expect(pause).not.toHaveBeenCalled()
  })
})
