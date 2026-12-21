const path = require('path')
const cypressCSS = require('@cypress-design/css')
const textboxConstants = require('@cypress-design/constants-textbox')

// Generates only the textbox styles listed here, rather than scanning all of
// constants-textbox, whose per-theme variant rules would otherwise all land in
// app and launchpad CSS. A textbox with an unlisted theme or variant renders
// without its colors and hover, focus and disabled states: add its
// `<theme>-<variant>-default` key here.
const textboxVariants = ['light-default-default']

function textboxClasses (value, key = '') {
  const isVariantKey = key.startsWith('light-') || key.startsWith('dark-')

  if (key === 'dark' || (isVariantKey && !textboxVariants.includes(key))) {
    return []
  }

  if (typeof value === 'string') {
    return [value]
  }

  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([childKey, child]) => textboxClasses(child, childKey))
  }

  return []
}

// The directory holding the `@cypress-design` component packages, found through
// one this package declares, whose entry is `dist/index.umd.js`. app and
// launchpad reuse this config, so the globs also cover the vue components that
// only they depend on.
const cypressDesignDir = path.resolve(require.resolve('@cypress-design/vue-icon'), '../../..')

/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [cypressCSS.TailwindConfig()],
  content: {
    files: [
      `${cypressDesignDir}/vue-*/dist/*.js`,
      `${cypressDesignDir}/react-*/dist/*.js`,
      `${cypressDesignDir}/constants-tabs/dist/*.js`,
      { raw: textboxClasses(textboxConstants).join(' '), extension: 'html' },
      './src/**/*.{vue,js,ts,jsx,tsx,scss,css}',
    ],
    extract: ['vue', 'js', 'tsx'].reduce((acc, ext) => {
      acc[ext] = cypressCSS.TailwindIconExtractor

      return acc
    }, {}),
  },
  theme: {
    extend: {
      zIndex: {
        '1': '1',
        '10': '10',
        '20': '20',
        '30': '30',
        '40': '40',
        '50': '50',
        '51': '51',
      },
      rotate: {
        '270': '270deg',
      },
    },
  },
  plugins: [
    function ({ addVariant }) {
      addVariant('children', '& > *')
    },
  ],
}
