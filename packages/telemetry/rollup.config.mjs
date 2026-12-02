import typescript from '@rollup/plugin-typescript'

// Bundles each browser entry point with everything it imports, plus its .d.ts:
// - browser/client.js: the full client that initializes OpenTelemetry (the app and launchpad)
// - browser/attach.js: forwards to the singleton the app initialized, without the OpenTelemetry SDK (the driver)
const config = [
  {
    input: ['src/client.ts', 'src/attach.ts'],
    output: {
      dir: 'browser',
      format: 'esm',
    },
    plugins: [
      typescript({
        tsconfig: 'tsconfig.browser.json',
      }),
    ],
  },
]

export default config
