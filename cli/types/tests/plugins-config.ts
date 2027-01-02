// checking types passed through setupNodeEvents

// does nothing
const pluginConfig: Cypress.PluginConfig = (on, config) => {}

// allows synchronous returns
const pluginConfig2: Cypress.PluginConfig = (on, config) => {
  config // $ExpectType PluginConfigOptions
  config.configFile // $ExpectType string
  config.fixturesFolder // $ExpectType string | false
  config.screenshotsFolder // $ExpectType string | false
  config.videoCompression // $ExpectType number | boolean
  config.projectRoot // $ExpectType string
  config.version // $ExpectType string
  config.testingType // $ExpectType TestingType
  config.browsers // $ExpectType Browser[]

  // https://github.com/cypress-io/cypress/issues/30420
  on('before:run', (details) => {
    details.config // $ExpectType PluginConfigOptions
    details.config.projectRoot // $ExpectType string
    details.config.configFile // $ExpectType string
    details.config.testingType // $ExpectType TestingType
    details.config.browsers // $ExpectType Browser[]
    details.specPattern // $ExpectType string | string[] | undefined

    if (Array.isArray(details.specPattern)) {
      details.specPattern.map((pattern) => pattern.length) // $ExpectType number[]
    }

    details.specPattern.map((pattern) => pattern) // $ExpectError
  })

  on('before:spec', (spec) => {
    spec.relativeToCommonRoot // $ExpectType string | undefined
    spec.specFileExtension // $ExpectType string | undefined
  })

  on('after:spec', (spec, results) => {
    results // $ExpectType RunResult | undefined

    if (!results) return

    results.stats.failures // $ExpectType number
  })

  on('after:spec', (spec, results) => {
    results.stats // $ExpectError
  })

  on('before:browser:launch', (browser, options) => {
    browser.displayName // $ExpectType string
    options.extensions // $ExpectType string[]
    options.args // $ExpectType string[]
    options.env // $ExpectType { [key: string]: any; }

    console.log('launching browser', browser.displayName)

    return options
  })

  on('file:preprocessor', (file) => {
    file.filePath // $ExpectType string
    file.outputPath // $ExpectType string
    file.shouldWatch // $ExpectType boolean
    file.getMaxListeners // $ExpectType () => number

    return file.outputPath
  })

  on('after:screenshot', (details) => {
    details.size // $ExpectType number
    details.takenAt // $ExpectType string
    details.duration // $ExpectType number
    details.dimensions // $ExpectType ScreenshotDimensions
    details.multipart // $ExpectType boolean
    details.pixelRatio // $ExpectType number | undefined
    details.name // $ExpectType string | null | undefined
    details.specName // $ExpectType string
    details.testFailure // $ExpectType boolean | undefined
    details.testAttemptIndex // $ExpectType number
    details.path // $ExpectType string
    details.scaled // $ExpectType boolean
    details.blackout // $ExpectType string[]

    return {
      path: '/path/to/screenshot',
      size: 1000,
      dimensions: {
        width: 100,
        height: 100,
      },
    }
  })

  on('task', {
    foo () {
      return true
    },
  })

  return {
    e2e: {
      baseUrl: 'http://localhost:3000',
    },
  }
}

// allows/disallows void returns
const pluginConfig3: Cypress.PluginConfig = (on, config) => {
  on('before:browser:launch', (browser, options) => {})

  on('file:preprocessor', (file) => {}) // $ExpectError

  on('after:screenshot', () => {})

  // FIXME: this should error, but doesn't because the type isn't quite right
  // on('task', { // $ExpectError
  //   foo() {}
  // })
}

// allows async returns
const pluginConfig4: Cypress.PluginConfig = (on, config) => {
  on('before:browser:launch', (browser, options) => {
    return Promise.resolve(options)
  })

  on('file:preprocessor', (file) => {
    return Promise.resolve(file.outputPath)
  })

  on('after:screenshot', () => {
    return Promise.resolve({})
  })

  on('task', {
    foo () {
      return Promise.resolve([])
    },
  })

  return Promise.resolve({
    e2e: {
      baseUrl: 'http://localhost:3000',
    },
  })
}

// allows a handler to resolve to nothing, but not to return a non-object
const pluginConfigAfterScreenshot: Cypress.PluginConfig = (on, config) => {
  on('after:screenshot', async (details) => {
    if (!details.testFailure) {
      return
    }

    return {
      path: `/screenshots/failures/attempt-${details.testAttemptIndex}.png`,
      dimensions: details.dimensions,
    }
  })

  on('after:screenshot', () => 'renamed-screenshot.png') // $ExpectError

  on('after:screenshot', async () => 'renamed-screenshot.png') // $ExpectError
}

// clip requires x and y, the shape Cypress.Dimensions describes
cy.screenshot({ clip: { x: 0, y: 0, width: 1280, height: 720 } })
cy.screenshot({ clip: { width: 1280, height: 720 } }) // $ExpectError

const clipRegion: Cypress.Dimensions = { x: 0, y: 0, width: 1280, height: 720 }

cy.screenshot({ clip: clipRegion })

// does not allow returning unknown properties
const pluginConfig5: Cypress.PluginConfig = (on, config) => { // $ExpectError
  return {
    unknownKey: 42,
  }
}
