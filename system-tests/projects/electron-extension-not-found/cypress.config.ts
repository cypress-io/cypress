export default {
  e2e: {
    supportFile: false,
    setupNodeEvents (on) {
      on('before:browser:launch', (_browser, launchOptions) => {
        launchOptions.extensions.push('/path/to/missing-extension')

        return launchOptions
      })
    },
  },
}
