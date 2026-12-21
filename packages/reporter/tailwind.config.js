/** @type {import('tailwindcss').Config} */

const { TailwindConfig, TailwindIconExtractor } = require('@cypress-design/css/tailwind')
const path = require('path')

// The directory holding the `@cypress-design` packages, found through one this
// package declares, whose entry is `dist/index.umd.js`
const cypressDesignDir = path.resolve(require.resolve('@cypress-design/react-icon'), '../../..')

module.exports = {
  presets: [TailwindConfig()],
  content: {
    files: [
      './src/**/*.{js,jsx,ts,tsx}',
      './index.html',
      `${cypressDesignDir}/*/dist/*.js`,
    ],
    extract: ['mdx', 'tsx', 'jsx', 'js', 'ts'].reduce((acc, ext) => {
      acc[ext] = TailwindIconExtractor

      return acc
    }, {}),
  },
  theme: {
    extend: {},
  },
  plugins: [],
}
