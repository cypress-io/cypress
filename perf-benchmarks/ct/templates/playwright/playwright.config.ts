import { defineConfig } from '@playwright/experimental-ct-react'

const CHROME = '/home/user/bench-work/chrome/cft-157.0.8103.78/chrome'

export default defineConfig({
  testDir: './playwright/component',
  reporter: [['./playwright/bench-reporter.ts'], ['list']],
  retries: 0,
  fullyParallel: false,
  use: {
    testIdAttribute: 'data-test',
    // Cypress component testing's default viewport, so both tools render the
    // same layout.
    viewport: { width: 500, height: 500 },
    // BENCH_PW_BROWSER=bundled launches the way a default install does: no
    // executablePath, so headless runs use Playwright's bundled Chrome
    // Headless Shell. Otherwise the pinned Chrome for Testing (or BENCH_CHROME).
    launchOptions: process.env.BENCH_PW_BROWSER === 'bundled' ? {} : {
      executablePath: process.env.BENCH_CHROME || CHROME,
    },
    trace: (process.env.PW_TRACE as 'off' | 'on' | 'retain-on-failure' | undefined) || 'off',
    video: (process.env.PW_VIDEO as 'off' | 'on' | 'retain-on-failure' | undefined) || 'off',
    screenshot: 'only-on-failure',
  },
})
