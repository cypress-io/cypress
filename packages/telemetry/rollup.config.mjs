import typescript from '@rollup/plugin-typescript'

// Each entry inlines the files it imports from this package's src/ and leaves
// npm imports such as `@opentelemetry/*` for the bundler of the package that
// imports it to resolve. src/attach.ts explains why it is an entry of its own.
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
