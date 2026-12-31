import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import os from 'os'
import fs from 'fs-extra'

import type { SpecWithRelativeRoot } from '../../../src/sources'
import { matchedSpecs, transformSpec, getLongestCommonPrefixFromPaths, getPathFromSpecPattern, matchesAnySpecPattern, matchesSpecPatterns } from '../../../src/sources'
import path from 'path'
import chokidar from 'chokidar'
import _ from 'lodash'
import type { FoundSpec } from '@packages/types'
import type { DataContext } from '../../../src'
import type { FindSpecs } from '../../../src/actions'
import { createTestDataContext } from '../helper'
import { defaultExcludeSpecPattern, defaultSpecPattern } from '@packages/config'
import FixturesHelper from '@tooling/system-tests'

function delay (ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

describe('matchedSpecs', () => {
  describe('got a single spec pattern from --spec via cli', () => {
    it('returns spec name only', () => {
      const result = matchedSpecs({
        projectRoot: '/var/folders/T/cy-projects/e2e',
        testingType: 'e2e',
        specAbsolutePaths: [
          '/var/folders/T/cy-projects/e2e/cypress/integration/screenshot_element_capture_spec.js',
        ],
        specPattern: '/var/folders/T/cy-projects/e2e/cypress/integration/screenshot_element_capture_spec.js',
      })

      const actual: SpecWithRelativeRoot[] = [{
        absolute: '/var/folders/T/cy-projects/e2e/cypress/integration/screenshot_element_capture_spec.js',
        baseName: 'screenshot_element_capture_spec.js',
        fileExtension: '.js',
        fileName: 'screenshot_element_capture_spec',
        name: 'cypress/integration/screenshot_element_capture_spec.js',
        relative: 'cypress/integration/screenshot_element_capture_spec.js',
        relativeToCommonRoot: 'screenshot_element_capture_spec.js',
        specFileExtension: '.js',
        specType: 'integration',
      }]

      expect(result).toEqual(actual)
    })
  })

  describe('got a multi spec pattern from --spec via cli', () => {
    it('removes all common path', () => {
      const result = matchedSpecs({
        projectRoot: '/var/folders/T/cy-projects/e2e',
        testingType: 'e2e',
        specAbsolutePaths: [
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_passing_spec.js',
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_hooks_spec.js',
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_failing_spec.js',
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_failing_hook_spec.js',
        ],
        specPattern: [
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_passing_spec.js',
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_hooks_spec.js',
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_failing_spec.js',
          '/var/folders/T/cy-projects/e2e/cypress/integration/simple_failing_h*_spec.js',
        ],
      })

      expect(result[0].relativeToCommonRoot).toEqual('simple_passing_spec.js')
      expect(result[1].relativeToCommonRoot).toEqual('simple_hooks_spec.js')
      expect(result[2].relativeToCommonRoot).toEqual('simple_failing_spec.js')
      expect(result[3].relativeToCommonRoot).toEqual('simple_failing_hook_spec.js')
    })
  })

  describe('generic glob from config', () => {
    it('infers common path from glob and returns spec name', () => {
      const result = matchedSpecs({
        projectRoot: '/Users/lachlan/code/work/cypress6/packages/app',
        testingType: 'e2e',
        specAbsolutePaths: [
          '/Users/lachlan/code/work/cypress6/packages/app/cypress/e2e/integration/files.spec.ts',
          '/Users/lachlan/code/work/cypress6/packages/app/cypress/e2e/integration/index.spec.ts',
        ],
        specPattern: 'cypress/e2e/integration/**/*.spec.ts',
      })

      expect(result[0].relativeToCommonRoot).toEqual('files.spec.ts')
      expect(result[1].relativeToCommonRoot).toEqual('index.spec.ts')
    })
  })

  describe('deeply nested test', () => {
    it('removes superfluous leading directories', () => {
      const result = matchedSpecs({
        projectRoot: '/var/folders/y5/T/cy-projects/e2e',
        testingType: 'e2e',
        specAbsolutePaths: [
          '/var/folders/y5/T/cy-projects/e2e/cypress/integration/nested-1/nested-2/screenshot_nested_file_spec.js',
        ],
        specPattern: '/var/folders/y5/T/cy-projects/e2e/cypress/integration/nested-1/nested-2/screenshot_nested_file_spec.js',
      })

      expect(result[0].relativeToCommonRoot).toEqual('screenshot_nested_file_spec.js')
    })
  })
})

describe('transformSpec', () => {
  it('handles backslashes by normalizing to posix, eg win32', () => {
    const result = transformSpec({
      projectRoot: 'C:\\Windows\\Project',
      testingType: 'e2e',
      absolute: 'C:\\Windows\\Project\\src\\spec.cy.js',
      commonRoot: 'C:\\Windows\\Project\\src',
      platform: 'win32',
      sep: '\\',
    })

    const actual: SpecWithRelativeRoot = {
      absolute: 'C:/Windows/Project/src/spec.cy.js',
      specFileExtension: '.cy.js',
      fileExtension: '.js',
      specType: 'integration',
      baseName: 'spec.cy.js',
      fileName: 'spec',
      relative: 'src/spec.cy.js',
      name: 'src/spec.cy.js',
      relativeToCommonRoot: 'C:/Windows/Project/src/spec.cy.js',
    }

    expect(result).toEqual(actual)
  })

  it('removes only the leading slash left after stripping the common root', () => {
    const result = transformSpec({
      projectRoot: '/project',
      testingType: 'e2e',
      absolute: '/project/cypress/e2e/nested/spec.cy.js',
      commonRoot: '/project/cypress',
      platform: 'linux',
      sep: '/',
    })

    expect(result.relativeToCommonRoot).toEqual('e2e/nested/spec.cy.js')
  })

  it('leaves the path alone when the common root already ends in a slash', () => {
    const result = transformSpec({
      projectRoot: '/project',
      testingType: 'e2e',
      absolute: '/project/cypress/e2e/nested/spec.cy.js',
      commonRoot: '/project/cypress/',
      platform: 'linux',
      sep: '/',
    })

    expect(result.relativeToCommonRoot).toEqual('e2e/nested/spec.cy.js')
  })
})

describe('findSpecs', () => {
  const projectRoot = path.join(os.tmpdir(), 'findSpecs')

  const fixture = [
    'node_modules/test/App.spec.js',
    'packages/node_modules/folder/App.spec.js',
    'component/App.spec.ts',
    'component/App.cy.ts',
    'component/App.cy.js',
    'e2e/onboarding.spec.ts',
    'e2e/onboarding.cy.ts',
    'e2e/onboarding.cy.js',
    'e2e/onboarding.cy.js.mp4',
  ]

  let ctx: DataContext

  beforeEach(async () => {
    await fs.remove(projectRoot)
    ctx = createTestDataContext('run')
    await ctx.fs.ensureDir(projectRoot)
    await Promise.all(fixture.map((element) => ctx.fs.outputFile(path.join(projectRoot, element), '')))
  })

  afterEach(async () => {
    await ctx.fs.remove(projectRoot)
  })

  it('excludes specs outside `specPattern`, even if passing a generic glob', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'e2e',
      specPattern: ['**/onboarding*'],
      configSpecPattern: ['e2e/*.{spec,cy}.{ts,js}'],
      excludeSpecPattern: [],
      additionalIgnorePattern: [],
    })

    expect(specs).toHaveLength(3)
  })

  it('find all the *.cy.{ts,js} excluding the e2e', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'component',
      specPattern: ['**/*.cy.{ts,js}'],
      configSpecPattern: ['**/*.cy.{ts,js}'],
      excludeSpecPattern: [],
      additionalIgnorePattern: ['e2e/*.{spec,cy}.{ts,js}'],
    })

    expect(specs).toHaveLength(2)
  })

  it('find all the *.{cy,spec}.{ts,js} excluding the e2e', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'component',
      specPattern: ['**/*.{cy,spec}.{ts,js}'],
      configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
      excludeSpecPattern: [],
      additionalIgnorePattern: ['e2e/*.{spec,cy}.{ts,js}'],
    })

    expect(specs).toHaveLength(3)
  })

  it('find all the e2e specs', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'e2e',
      specPattern: ['e2e/*.{cy,spec}.{ts,js}'],
      configSpecPattern: ['e2e/*.{cy,spec}.{ts,js}'],
      excludeSpecPattern: [],
      additionalIgnorePattern: [],
    })

    expect(specs).toHaveLength(3)
  })

  it('ignores node_modules if excludeSpecPattern is empty array', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'component',
      specPattern: ['**/*.{cy,spec}.{ts,js}'],
      configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
      excludeSpecPattern: [],
      additionalIgnorePattern: [],
    })

    expect(specs).toHaveLength(6)
  })

  it('ignores e2e tests if additionalIgnorePattern is set', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'component',
      specPattern: ['**/*.{cy,spec}.{ts,js}'],
      configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
      additionalIgnorePattern: ['e2e/*.{spec,cy}.{ts,js}'],
      excludeSpecPattern: [],
    })

    expect(specs).toHaveLength(3)
  })

  it('respects excludeSpecPattern', async () => {
    const specs = await ctx.project.findSpecs({
      projectRoot,
      testingType: 'component',
      specPattern: ['**/*.{cy,spec}.{ts,js}'],
      configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
      additionalIgnorePattern: ['e2e/*.{spec,cy}.{ts,js}'],
      excludeSpecPattern: ['**/*'],
    })

    expect(specs).toHaveLength(0)
  })
})

describe('getLongestCommonPrefixFromPaths', () => {
  it('with cypress', () => {
    const lcp = getLongestCommonPrefixFromPaths([
      'cypress/component/foo/meta-component-test.cy.ts',
      'cypress/component/bar/meta-component-test.cy.ts',
    ])

    expect(lcp).toEqual('cypress/component')
  })

  it('with src and cypress', () => {
    const lcp = getLongestCommonPrefixFromPaths([
      'cypress/component/foo/meta-component-test.cy.ts',
      'cypress/component/bar/meta-component-test.cy.ts',
      'src/frontend/MyComponent.cy.ts',
    ])

    expect(lcp).toEqual('')
  })

  it('with src', () => {
    const lcp = getLongestCommonPrefixFromPaths([
      'src/frontend/MyComponent.cy.ts',
      'src/MyComponent.cy.ts',
    ])

    expect(lcp).toEqual('src')
  })

  it('with backslash-separated paths', () => {
    const lcp = getLongestCommonPrefixFromPaths([
      'src\\frontend\\MyComponent.cy.ts',
      'src\\MyComponent.cy.ts',
    ])

    expect(lcp).toEqual('src')
  })

  it('with 1 path', () => {
    const lcp = getLongestCommonPrefixFromPaths([
      'src/frontend/MyComponent.cy.ts',
    ])

    expect(lcp).toEqual('src/frontend')
  })
})

describe('getPathFromSpecPattern', () => {
  describe('dirname', () => {
    it('returns pattern without change if it is do not a glob', () => {
      const specPattern = 'cypress/e2e/foo.spec.ts'
      const defaultFileName = getPathFromSpecPattern({ specPattern, testingType: 'e2e' })

      expect(defaultFileName).toEqual(specPattern)
    })

    it('remove ** from glob if it is not in the beginning', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/**/foo.spec.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/foo.spec.ts')
    })

    it('replace ** for cypress if it starts with **', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: '**/e2e/foo.spec.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/e2e/foo.spec.ts')
    })

    it('replace ** for cypress if it starts with ** and omit extra **', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: '**/**/foo.spec.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/foo.spec.ts')
    })

    it('selects first option if there are multiples possibilities of values', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: '{cypress,tests}/{integration,e2e}/foo.spec.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/integration/foo.spec.ts')
    })
  })

  describe('filename', () => {
    it('replace * for filename', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/*.spec.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/e2e/spec.spec.ts')
    })

    it('selects first option if there are multiples possibilities of values', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/{foo,filename}.spec.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/e2e/foo.spec.ts')
    })
  })

  describe('test extension', () => {
    it('replace * for filename', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/filename.*.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/e2e/filename.cy.ts')
    })

    it('selects first option if there are multiples possibilities of values', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/filename.{spec,cy}.ts', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/e2e/filename.spec.ts')
    })
  })

  describe('lang extension', () => {
    it('if project use TS, set TS as extension if it exists in the glob', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/filename.cy.ts', testingType: 'e2e', fileExtensionToUse: 'ts' })

      expect(defaultFileName).toEqual('cypress/e2e/filename.cy.ts')
    })

    it('if project use TS, set TS as extension if it exists in the options of extensions', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/filename.cy.{js,ts,tsx}', testingType: 'e2e', fileExtensionToUse: 'ts' })

      expect(defaultFileName).toEqual('cypress/e2e/filename.cy.ts')
    })

    it('if project use TS, do not set TS as extension if it do not exists in the options of extensions', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/filename.cy.{js,jsx}', testingType: 'e2e', fileExtensionToUse: 'ts' })

      expect(defaultFileName).toEqual('cypress/e2e/filename.cy.js')
    })

    it('selects first option if there are multiples possibilities of values', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/e2e/filename.cy.{ts,js}', testingType: 'e2e' })

      expect(defaultFileName).toEqual('cypress/e2e/filename.cy.ts')
    })
  })

  describe('extra cases', () => {
    it('creates specName for tests/*.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'tests/*.js', testingType: 'e2e' })

      expect(defaultFileName).toEqual('tests/spec.js')
    })

    it('creates specName for src/*-test.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'src/*-test.js', testingType: 'e2e' })

      expect(defaultFileName).toEqual('src/spec-test.js')
    })

    it('creates specName for src/*.foo.bar.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'src/*.foo.bar.js', testingType: 'e2e' })

      expect(defaultFileName).toEqual('src/spec.foo.bar.js')
    })

    it('creates specName for src/prefix.*.test.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'src/prefix.*.test.js', testingType: 'e2e' })

      expect(defaultFileName).toEqual('src/prefix.cy.test.js')
    })

    it('creates specName for src/*/*.test.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'src/*/*.test.js', testingType: 'e2e' })

      expect(defaultFileName).toEqual('src/e2e/spec.test.js')
    })

    it('creates specName for src-*/**/*.test.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'src-*/**/*.test.js', testingType: 'e2e' })

      expect(defaultFileName).toEqual('src-e2e/spec.test.js')
    })

    it('creates specName for src/*.test.(js|jsx)', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'src/*.test.(js|jsx)', testingType: 'component' })

      const possiblesFileNames = ['src/ComponentName.test.jsx', 'src/ComponentName.test.js']

      expect(possiblesFileNames.includes(defaultFileName)).toEqual(true)
    })

    it('creates specName for (src|components)/**/*.test.js', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: '(src|components)/**/*.test.js', testingType: 'component' })

      const possiblesFileNames = ['src/ComponentName.test.js', 'components/ComponentName.test.js']

      expect(possiblesFileNames.includes(defaultFileName)).toEqual(true)
    })

    it('creates specName for e2e/**/*.cy.{js,jsx,ts,tsx}', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'e2e/**/*.cy.{js,jsx,ts,tsx}', testingType: 'e2e' })

      expect(defaultFileName).toEqual('e2e/spec.cy.js')
    })

    it('creates specName for cypress/component-tests/**/*', () => {
      const defaultFileName = getPathFromSpecPattern({ specPattern: 'cypress/component-tests/**/*', testingType: 'component', fileExtensionToUse: 'ts' })

      expect(defaultFileName).toEqual('cypress/component-tests/ComponentName.cy.ts')
    })
  })
})

describe('matchesAnySpecPattern', () => {
  const e2ePattern = [defaultSpecPattern.e2e]
  const componentPattern = [defaultSpecPattern.component]

  it('matches a posix path against a pattern with directory segments', () => {
    expect(matchesAnySpecPattern('cypress/e2e/foo.cy.ts', e2ePattern, '/')).toBe(true)
    expect(matchesAnySpecPattern('cypress/support/e2e.ts', e2ePattern, '/')).toBe(false)
  })

  it('matches a windows path against a pattern with directory segments', () => {
    expect(matchesAnySpecPattern('cypress\\e2e\\foo.cy.ts', e2ePattern, '\\')).toBe(true)
    expect(matchesAnySpecPattern('cypress\\e2e\\nested\\foo.cy.ts', e2ePattern, '\\')).toBe(true)
    expect(matchesAnySpecPattern('cypress\\support\\e2e.ts', e2ePattern, '\\')).toBe(false)
  })

  it('matches a windows path against a pattern written with windows separators', () => {
    expect(matchesAnySpecPattern('cypress\\e2e\\nested\\foo.cy.ts', ['cypress\\e2e\\**\\*.cy.ts'], '\\')).toBe(true)
    expect(matchesAnySpecPattern('cypress\\support\\e2e.ts', ['cypress\\e2e\\**\\*.cy.ts'], '\\')).toBe(false)
  })

  it('matches a windows path against a pattern without directory segments', () => {
    expect(matchesAnySpecPattern('src\\components\\Foo.cy.tsx', componentPattern, '\\')).toBe(true)
    expect(matchesAnySpecPattern('src\\components\\Foo.tsx', componentPattern, '\\')).toBe(false)
  })

  it('matches against any of the provided patterns', () => {
    expect(matchesAnySpecPattern('tests\\e2e\\foo.cy.js', [...e2ePattern, 'tests/e2e/**/*.cy.js'], '\\')).toBe(true)
    expect(matchesAnySpecPattern('tests/e2e/foo.cy.js', [], '/')).toBe(false)
  })
})

describe('matchesSpecPatterns', () => {
  const e2ePatterns = { specPattern: [defaultSpecPattern.e2e], excludeSpecPattern: [defaultExcludeSpecPattern.e2e] }

  it('matches a spec against the default e2e pattern', () => {
    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.cy.ts', e2ePatterns, '/')).toBe(true)
    expect(matchesSpecPatterns('cypress/support/e2e.ts', e2ePatterns, '/')).toBe(false)
  })

  it('rejects a spec that also matches an excludeSpecPattern', () => {
    const patterns = { specPattern: [defaultSpecPattern.e2e], excludeSpecPattern: ['**/*.skip.cy.ts'] }

    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.skip.cy.ts', patterns, '/')).toBe(false)
    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.cy.ts', patterns, '/')).toBe(true)
  })

  it('matches files inside dot directories', () => {
    expect(matchesSpecPatterns('cypress/e2e/.drafts/payment.cy.ts', e2ePatterns, '/')).toBe(true)
  })

  it('matches a pattern without a slash against the file name at any depth', () => {
    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.cy.ts', { specPattern: ['*.cy.ts'] }, '/')).toBe(true)
  })

  it('matches nothing without a specPattern', () => {
    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.cy.ts', { excludeSpecPattern: [] }, '/')).toBe(false)
  })

  it('reads windows separators in patterns as directory separators on windows', () => {
    const patterns = { specPattern: ['cypress\\e2e\\**\\*.cy.ts'], excludeSpecPattern: ['cypress\\e2e\\legacy\\**'] }

    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.cy.ts', patterns, '\\')).toBe(true)
    expect(matchesSpecPatterns('cypress/e2e/legacy/payment.cy.ts', patterns, '\\')).toBe(false)
  })

  it('matches a windows path on windows', () => {
    expect(matchesSpecPatterns('cypress\\e2e\\checkout\\payment.cy.ts', e2ePatterns, '\\')).toBe(true)
    expect(matchesSpecPatterns('cypress\\support\\e2e.ts', e2ePatterns, '\\')).toBe(false)
  })

  it('reads backslashes in patterns as escapes on posix', () => {
    expect(matchesSpecPatterns('cypress/e2e/checkout/payment.cy.ts', { specPattern: ['cypress\\e2e\\**\\*.cy.ts'] }, '/')).toBe(false)
  })
})

describe('_makeSpecWatcher', () => {
  let ctx: DataContext
  let specWatcher: chokidar.FSWatcher
  let specWatcherPath: string

  beforeEach(async function () {
    FixturesHelper.remove()

    specWatcherPath = await FixturesHelper.scaffoldProject('spec-watcher')

    ctx = createTestDataContext('open', { projectRoot: specWatcherPath })
  }, 20000)

  afterEach(async () => {
    await specWatcher.close()
    ctx.destroy()
  })

  const SUPPORT_FILE = path.join('cypress', 'support', 'e2e.js')
  const SPEC_FILE1 = path.join('cypress', 'e2e', 'foo.cy.js')
  const SPEC_FILE2 = path.join('cypress', 'e2e', 'some', 'new', 'folder', 'foo.cy.js')
  const SPEC_FILE3 = path.join('cypress', 'e2e', 'some', 'new', 'folder', 'foo.spec.ts')
  const SPEC_FILE_ABC = path.join('cypress', 'e2e', 'some', 'new', 'folder', 'abc.ts')
  const RENAMED_SPEC_FILE1 = path.join('cypress', 'e2e', 'bar.cy.js')

  const writeFiles = () => {
    return Promise.all([
      ctx.actions.file.writeFileInProject(SUPPORT_FILE, '// foo'),
      ctx.actions.file.writeFileInProject(SPEC_FILE1, '// foo'),
      ctx.actions.file.writeFileInProject(SPEC_FILE2, '// foo'),
      ctx.actions.file.writeFileInProject(SPEC_FILE3, '// foo'),
      ctx.actions.file.writeFileInProject(SPEC_FILE_ABC, '// foo'),
    ])
  }

  it('watch for changes on files based on the specPattern', async function () {
    specWatcher = ctx.project._makeSpecWatcher({
      projectRoot: specWatcherPath,
      specPattern: ['**/*.{cy,spec}.{ts,js}'],
      excludeSpecPattern: ['**/ignore.spec.ts'],
      additionalIgnorePattern: ['additional.ignore.cy.js'],
    })

    await new Promise((resolve) => specWatcher.once('ready', resolve))

    const allFiles = new Set()

    specWatcher.on('add', (filePath) => allFiles.add(filePath))
    specWatcher.on('change', (filePath) => allFiles.add(filePath))

    await writeFiles()

    let attempt = 0

    while (allFiles.size < 3 && attempt++ <= 100) {
      await delay(10)
    }

    expect(Array.from(allFiles).sort()).toEqual([
      SPEC_FILE1,
      SPEC_FILE2,
      SPEC_FILE3,
    ])

    expect(Array.from(allFiles)).not.toContain(SUPPORT_FILE)
  })

  it('watch for changes on files with multiple specPatterns', async function () {
    specWatcher = ctx.project._makeSpecWatcher({
      projectRoot: specWatcherPath,
      specPattern: ['**/*.{cy,spec}.{ts,js}', '**/abc.ts'],
      excludeSpecPattern: ['**/ignore.spec.ts'],
      additionalIgnorePattern: ['additional.ignore.cy.js'],
    })

    await new Promise((resolve) => specWatcher.on('ready', resolve))

    const allFiles = new Set()

    specWatcher.on('add', (filePath) => allFiles.add(filePath))
    specWatcher.on('change', (filePath) => allFiles.add(filePath))

    await writeFiles()

    let attempt = 0

    while (allFiles.size < 3 && attempt++ <= 100) {
      await delay(10)
    }

    expect(Array.from(allFiles).sort()).toEqual([
      SPEC_FILE1,
      SPEC_FILE_ABC,
      SPEC_FILE2,
      SPEC_FILE3,
    ])

    expect(Array.from(allFiles)).not.toContain(SUPPORT_FILE)
  })

  it('watch for renames on files based on a specPattern containing a directory', async function () {
    specWatcher = ctx.project._makeSpecWatcher({
      projectRoot: specWatcherPath,
      specPattern: ['cypress/e2e/**/*.cy.js'],
      excludeSpecPattern: ['**/ignore.spec.ts'],
      additionalIgnorePattern: ['additional.ignore.cy.js'],
    })

    await new Promise((resolve) => specWatcher.on('ready', resolve))

    const allFiles = new Set()

    specWatcher.on('add', (filePath) => allFiles.add(filePath))
    specWatcher.on('change', (filePath) => allFiles.add(filePath))
    specWatcher.on('unlink', (filePath) => allFiles.delete(filePath))

    await writeFiles()
    await ctx.actions.file.moveFileInProject(SPEC_FILE1, RENAMED_SPEC_FILE1)
    await delay(1000)

    expect(Array.from(allFiles).sort()).toEqual([
      RENAMED_SPEC_FILE1,
      SPEC_FILE2,
    ])

    expect(Array.from(allFiles)).not.toContain(SPEC_FILE1)
  })

  it('do not throw if file/folder is deleted while ignoring files', async function () {
    specWatcher = ctx.project._makeSpecWatcher({
      projectRoot: specWatcherPath,
      specPattern: ['**/*.{cy,spec}.{ts,js}', '**/abc.ts'],
      excludeSpecPattern: ['**/ignore.spec.ts'],
      additionalIgnorePattern: ['additional.ignore.cy.js'],
    })

    await new Promise((resolve) => specWatcher.on('ready', resolve))

    const allFiles = new Set()

    specWatcher.on('add', (filePath) => allFiles.add(filePath))
    specWatcher.on('change', (filePath) => allFiles.add(filePath))
    specWatcher.on('unlink', (filePath) => allFiles.delete(filePath))

    await writeFiles()
    await ctx.actions.file.removeFileInProject(SPEC_FILE1)
    await delay(1000)

    expect(Array.from(allFiles).sort()).toEqual([
      SPEC_FILE_ABC,
      SPEC_FILE2,
      SPEC_FILE3,
    ])

    expect(Array.from(allFiles)).not.toContain(SPEC_FILE1)
    expect(Array.from(allFiles)).not.toContain(SUPPORT_FILE)
  })
})

describe('startSpecWatcher', () => {
  const projectRoot = 'tmp'

  let ctx: DataContext

  describe('run mode', () => {
    beforeEach(async () => {
      ctx = createTestDataContext('run')

      ctx.coreData.currentProject = projectRoot
    })

    it('early return specWatcher', () => {
      const onStub = vi.fn()

      vi.spyOn(chokidar, 'watch').mockImplementation(() => {
        const mockWatcher = {
          on: onStub,
          close: () => ({ catch: () => {} }),
        } as unknown

        return mockWatcher as chokidar.FSWatcher
      })

      let handleFsChange

      vi.spyOn(_, 'debounce').mockImplementation((funcToDebounce) => {
        handleFsChange = () => funcToDebounce()

        return handleFsChange as _.DebouncedFunc<any>
      })

      ctx.project.startSpecWatcher({
        projectRoot,
        testingType: 'e2e',
        specPattern: ['**/*.{cy,spec}.{ts,js}'],
        configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
        excludeSpecPattern: ['**/ignore.spec.ts'],
        additionalIgnorePattern: ['additional.ignore.cy.js'],
      })

      expect(_.debounce).not.toHaveBeenCalled()

      expect(chokidar.watch).not.toHaveBeenCalled()

      expect(onStub).not.toHaveBeenCalled()
    })
  })

  describe('open mode', () => {
    beforeEach(() => {
      ctx = createTestDataContext('open')

      ctx.coreData.currentProject = projectRoot
    })

    it('throws if no current project defined', async () => {
      ctx.coreData.currentProject = null

      try {
        await ctx.project.startSpecWatcher({
          projectRoot,
          testingType: 'e2e',
          specPattern: ['**/*.{cy,spec}.{ts,js}'],
          configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
          excludeSpecPattern: ['**/ignore.spec.ts'],
          additionalIgnorePattern: [],
        })
      } catch (error) {
        return
      }

      throw new Error('Should have thrown error')
    })

    it('creates file watcher based on given config properties', async () => {
      const onStub = vi.fn()

      vi.spyOn(chokidar, 'watch').mockImplementation(() => {
        const mockWatcher = {
          on: onStub,
          close: () => ({ catch: () => {} }),
        } as unknown

        return mockWatcher as chokidar.FSWatcher
      })

      let handleFsChange

      vi.spyOn(_, 'debounce').mockImplementation((funcToDebounce) => {
        handleFsChange = () => funcToDebounce()

        return handleFsChange as _.DebouncedFunc<any>
      })

      await ctx.project.startSpecWatcher({
        projectRoot,
        testingType: 'e2e',
        specPattern: ['**/*.{cy,spec}.{ts,js}'],
        configSpecPattern: ['**/*.{cy,spec}.{ts,js}'],
        excludeSpecPattern: ['**/ignore.spec.ts'],
        additionalIgnorePattern: ['additional.ignore.cy.js'],
      })

      expect(_.debounce).toHaveBeenCalledWith(expect.any(Function), 250)

      expect(chokidar.watch).toHaveBeenCalledWith('.', {
        ignoreInitial: true,
        cwd: projectRoot,
        ignored: ['**/node_modules/**', '**/ignore.spec.ts', 'additional.ignore.cy.js', expect.any(Function)],
        ignorePermissionErrors: true,
      })

      expect(onStub).toHaveBeenCalledWith('all', handleFsChange)
    })

    it('implements change handler with duplicate result handling', async () => {
      const mockFoundSpecs = [
        { name: 'test-1.cy.js' },
        { name: 'test-2.cy.js' },
        { name: 'test-3.cy.js' },
      ] as FoundSpec[]

      // @ts-expect-error - the mocks are `FoundSpec`s without `relativeToCommonRoot`
      vi.spyOn(ctx.project, 'findSpecs').mockResolvedValue(mockFoundSpecs)
      vi.spyOn(ctx.actions.project, 'setSpecs')

      vi.spyOn(chokidar, 'watch').mockImplementation(() => {
        const mockWatcher = {
          on: () => {},
          close: () => ({ catch: () => {} }),
        } as unknown

        return mockWatcher as chokidar.FSWatcher
      })

      let handleFsChange

      vi.spyOn(_, 'debounce').mockImplementation((funcToDebounce) => {
        handleFsChange = () => funcToDebounce()

        return handleFsChange as _.DebouncedFunc<any>
      })

      const watchOptions: FindSpecs<string[]> = {
        projectRoot,
        testingType: 'e2e',
        specPattern: ['**/*.{cy,spec}.{ts,js}'],
        configSpecPattern: ['**/ignore.spec.ts'],
        excludeSpecPattern: ['additional.ignore.cy.js'],
        additionalIgnorePattern: [],
      }

      await ctx.project.startSpecWatcher(watchOptions)

      // Set internal specs state to the stubbed found value to simulate irrelevant FS changes
      // @ts-expect-error - the mocks are `FoundSpec`s without `relativeToCommonRoot`
      ctx.project.setSpecs(mockFoundSpecs)

      await handleFsChange()

      expect(ctx.project.findSpecs).toHaveBeenCalledWith(watchOptions)
      expect(ctx.actions.project.setSpecs).not.toHaveBeenCalled()

      // Update internal specs state so that a change will be detected on next FS event
      const updatedSpecs = [...mockFoundSpecs, { name: 'test-4.cy.js' }] as FoundSpec[]

      // @ts-expect-error - the mocks are `FoundSpec`s without `relativeToCommonRoot`
      ctx.project.setSpecs(updatedSpecs)

      await handleFsChange()

      expect(ctx.project.findSpecs).toHaveBeenCalledWith(watchOptions)
      // @ts-expect-error - the mocks are `FoundSpec`s without `relativeToCommonRoot`
      expect(ctx.actions.project.setSpecs).toHaveBeenCalledWith(mockFoundSpecs)
    })
  })
})

describe('ProjectDataSource', () => {
  let ctx: DataContext

  beforeEach(() => {
    ctx = createTestDataContext('run')
    ctx.coreData.currentProject = 'foo-project'
    ctx.coreData.currentTestingType = 'e2e'
  })

  describe('#defaultSpecFilename', () => {
    it('yields default if no spec pattern is set', async () => {
      vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: [] })

      const defaultSpecFileName = await ctx.project.defaultSpecFileName()

      expect(defaultSpecFileName).toEqual('cypress/e2e/spec.cy.js')
    })

    it('yields default if the spec pattern is default', async () => {
      vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: [defaultSpecPattern.e2e] })
      const defaultSpecFileName = await ctx.project.defaultSpecFileName()

      expect(defaultSpecFileName).toEqual('cypress/e2e/spec.cy.js')
    })

    it('yields common prefix if there are existing specs', async () => {
      vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: ['cypress/e2e/**/*'] })
      // @ts-expect-error - the mocks are `FoundSpec`s without `relativeToCommonRoot`
      ctx.project.setSpecs([
        { relative: 'cypress/e2e/foo/spec.js' },
        { relative: 'cypress/e2e/foo/bar/spec.js' },
      ] as FoundSpec[])

      const defaultSpecFileName = await ctx.project.defaultSpecFileName()

      expect(defaultSpecFileName).toEqual('cypress/e2e/foo/spec.cy.js')
    })

    it('yields spec pattern guess if there are no existing specs', async () => {
      vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: ['cypress/integration/**/*'] })

      const defaultSpecFileName = await ctx.project.defaultSpecFileName()

      expect(defaultSpecFileName).toEqual('cypress/integration/spec.cy.js')
    })

    it('yields correct filename from specpattern if there are existing specs', async () => {
      vi.spyOn(ctx.lifecycleManager, 'getConfigFileContents').mockResolvedValue({})

      ctx.coreData.currentTestingType = 'component'
      vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: ['cypress/component-tests/*.spec.js'] })
      // @ts-expect-error - the mocks are `FoundSpec`s without `relativeToCommonRoot`
      ctx.project.setSpecs([
        { relative: 'cypress/component-tests/foo/spec.spec.js' },
        { relative: 'cypress/component-tests/foo/spec2.spec.js' },
      ] as FoundSpec[])

      const defaultSpecFileName = await ctx.project.defaultSpecFileName()

      expect(defaultSpecFileName).toEqual('cypress/component-tests/foo/ComponentName.spec.js')
    })

    describe('jsx/tsx handling', () => {
      beforeEach(async () => {
        ctx.coreData.currentTestingType = 'component'
        await ctx.actions.file.writeFileInProject(path.join('src', 'components', 'App.jsx'), '// foo')
      })

      it('yields correct jsx extension if there are jsx files and specPattern allows', async () => {
        vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: [defaultSpecPattern.component] })
        vi.spyOn(ctx.project, 'specPatternsByTestingType').mockResolvedValue({ specPattern: [defaultSpecPattern.component] })

        const defaultSpecFileName = await ctx.project.defaultSpecFileName()

        expect(defaultSpecFileName).toEqual('cypress/component/ComponentName.cy.jsx', defaultSpecFileName)
      })

      it('yields non-jsx extension if there are jsx files but specPattern disallows', async () => {
        vi.spyOn(ctx.project, 'specPatterns').mockResolvedValue({ specPattern: ['cypress/component/*.cy.js'] })
        vi.spyOn(ctx.project, 'specPatternsByTestingType').mockResolvedValue({ specPattern: ['cypress/component/*.cy.js'] })

        const defaultSpecFileName = await ctx.project.defaultSpecFileName()

        // specPattern does not allow for jsx, so generated spec name should not use jsx extension
        expect(defaultSpecFileName).toEqual('cypress/component/ComponentName.cy.js', defaultSpecFileName)
      })
    })
  })

  describe('specPatternsByTestingType', () => {
    describe('when custom patterns configured', () => {
      beforeEach(() => {
        vi.spyOn(ctx.lifecycleManager, 'getConfigFileContents').mockResolvedValue({
          e2e: {
            specPattern: 'abc',
            excludeSpecPattern: 'def',
          },
          component: {
            specPattern: 'uvw',
            excludeSpecPattern: 'xyz',
          } as any,
        })
      })

      it('should return custom e2e patterns', async () => {
        expect(await ctx.project.specPatternsByTestingType('e2e')).toEqual({
          specPattern: ['abc'],
          excludeSpecPattern: ['def'],
        })
      })

      it('should return custom component patterns', async () => {
        expect(await ctx.project.specPatternsByTestingType('component')).toEqual({
          specPattern: ['uvw'],
          excludeSpecPattern: ['xyz'],
        })
      })
    })

    describe('when no custom patterns configured', () => {
      const wrapInArray = (value: string | string[]): string[] => {
        return Array.isArray(value) ? value : [value]
      }

      beforeEach(() => {
        vi.spyOn(ctx.lifecycleManager, 'getConfigFileContents').mockResolvedValue({})
      })

      it('should return default e2e patterns', async () => {
        expect(await ctx.project.specPatternsByTestingType('e2e')).toEqual({
          specPattern: wrapInArray(defaultSpecPattern.e2e),
          excludeSpecPattern: wrapInArray(defaultExcludeSpecPattern.e2e),
        })
      })

      it('should return default component patterns', async () => {
        expect(await ctx.project.specPatternsByTestingType('component')).toEqual({
          specPattern: wrapInArray(defaultSpecPattern.component),
          excludeSpecPattern: wrapInArray(defaultExcludeSpecPattern.component),
        })
      })
    })
  })

  describe('#matchesSpecPattern', () => {
    beforeEach(() => {
      vi.spyOn(ctx.project, 'specPatternsByTestingType').mockImplementation(async (testingType) => {
        return testingType === 'e2e'
          ? { specPattern: [defaultSpecPattern.e2e], excludeSpecPattern: [defaultExcludeSpecPattern.e2e] }
          : { specPattern: [defaultSpecPattern.component], excludeSpecPattern: defaultExcludeSpecPattern.component }
      })
    })

    it('checks the patterns of the current testing type', async () => {
      expect(await ctx.project.matchesSpecPattern('cypress/e2e/checkout/payment.cy.ts')).toBe(true)
      expect(await ctx.project.matchesSpecPattern('src/components/PaymentForm.cy.tsx')).toBe(false)
    })

    it('checks the patterns of the testing type it is given', async () => {
      expect(await ctx.project.matchesSpecPattern('src/components/PaymentForm.cy.tsx', 'component')).toBe(true)
      expect(await ctx.project.matchesSpecPattern('src/components/__snapshots__/PaymentForm.cy.tsx', 'component')).toBe(false)
    })

    it('returns false without a current project', async () => {
      ctx.coreData.currentProject = null

      expect(await ctx.project.matchesSpecPattern('cypress/e2e/checkout/payment.cy.ts')).toBe(false)
    })

    it('returns false without a testing type', async () => {
      ctx.coreData.currentTestingType = null

      expect(await ctx.project.matchesSpecPattern('cypress/e2e/checkout/payment.cy.ts')).toBe(false)
    })
  })

  describe('#getCodeGenCandidates', () => {
    it('rejects without a current project', async () => {
      ctx.coreData.currentProject = null

      await expect(ctx.project.getCodeGenCandidates('*.vue')).rejects.toThrow('Cannot find components without currentProject.')
    })
  })

  describe('#getUnmatchedPatterns', () => {
    const makeSpec = (relative: string) => ({ relative } as import('@packages/types').SpecWithRelativeRoot)

    it('returns empty array when all patterns match found specs', () => {
      const specs = [
        makeSpec('cypress/e2e/foo.cy.ts'),
        makeSpec('cypress/e2e/bar.cy.ts'),
      ]

      const unmatched = ctx.project.getUnmatchedPatterns(
        ['cypress/e2e/foo.cy.ts', 'cypress/e2e/bar.cy.ts'],
        specs,
      )

      expect(unmatched).toEqual([])
    })

    it('returns patterns that did not match any spec', () => {
      const specs = [
        makeSpec('cypress/e2e/foo.cy.ts'),
      ]

      const unmatched = ctx.project.getUnmatchedPatterns(
        ['cypress/e2e/foo.cy.ts', 'cypress/e2e/nonexistent.cy.ts'],
        specs,
      )

      expect(unmatched).toEqual(['cypress/e2e/nonexistent.cy.ts'])
    })

    it('returns all patterns when no specs are found', () => {
      const unmatched = ctx.project.getUnmatchedPatterns(
        ['cypress/e2e/foo.cy.ts', 'cypress/e2e/bar.cy.ts'],
        [],
      )

      expect(unmatched).toEqual(['cypress/e2e/foo.cy.ts', 'cypress/e2e/bar.cy.ts'])
    })

    it('correctly matches glob patterns against found specs', () => {
      const specs = [
        makeSpec('cypress/e2e/foo.cy.ts'),
        makeSpec('cypress/e2e/bar.cy.ts'),
      ]

      const unmatched = ctx.project.getUnmatchedPatterns(
        ['cypress/e2e/**/*.cy.ts', 'cypress/e2e/nonexistent.cy.ts'],
        specs,
      )

      expect(unmatched).toEqual(['cypress/e2e/nonexistent.cy.ts'])
    })

    // https://github.com/cypress-io/cypress/issues/34160
    it('matches regex-style alternation groups consistently with spec discovery', () => {
      const specs = [
        makeSpec('tests/a/a_page.js'),
        makeSpec('tests/b/b_page.js'),
      ]

      const unmatched = ctx.project.getUnmatchedPatterns(
        ['tests/(a|b)/*.js'],
        specs,
      )

      expect(unmatched).toEqual([])
    })

    it('matches brace expansion patterns', () => {
      const specs = [
        makeSpec('tests/a/a_page.js'),
        makeSpec('tests/b/b_page.js'),
      ]

      const unmatched = ctx.project.getUnmatchedPatterns(
        ['tests/{a,b}/*.js'],
        specs,
      )

      expect(unmatched).toEqual([])
    })
  })
})

describe('getResolvedConfigFields', () => {
  let ctx: DataContext

  beforeEach(() => {
    ctx = createTestDataContext('open')
    vi.spyOn(ctx.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({
      resolved: {
        baseUrl: { value: 'http://localhost:3000', from: 'config' },
        env: {
          apiKey: { value: 'env-secret', from: 'config' },
          fromProcess: { value: 'process-secret', from: 'env' },
        },
        expose: {
          publicFlag: { value: 'exposed', from: 'config' },
        },
      },
    } as any)
  })

  it('returns env keys without their values', async () => {
    const fields = await ctx.project.getResolvedConfigFields()

    expect(fields.find((f) => f.field === 'env')).toEqual({
      field: 'env',
      from: 'env',
      value: { apiKey: '*****', fromProcess: '*****' },
    })

    expect(JSON.stringify(fields)).not.toContain('secret')
  })

  it('returns expose and other config values unchanged', async () => {
    const fields = await ctx.project.getResolvedConfigFields()

    expect(fields.find((f) => f.field === 'expose')).toEqual({
      field: 'expose',
      from: 'expose',
      value: { publicFlag: 'exposed' },
    })

    expect(fields.find((f) => f.field === 'baseUrl')).toEqual({
      field: 'baseUrl',
      from: 'config',
      value: 'http://localhost:3000',
    })
  })
})
