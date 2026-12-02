import { defineConfig } from '@playwright/test'

const CHROME_FOR_TESTING_157 = '/home/user/bench-work/chrome/cft-157.0.8103.78/chrome'

type TraceMode = 'off' | 'on' | 'retain-on-failure' | 'on-first-retry' | 'on-all-retries' | 'retain-on-first-failure'
type VideoMode = 'off' | 'on' | 'retain-on-failure' | 'on-first-retry'

// Workers come from the CLI (--workers). Each worker gets its own backend on
// FH_APP_PORT + 2 * parallelIndex; see playwright/fixtures.ts.
export default defineConfig({
  testDir: 'playwright/tests',
  reporter: [['./playwright/bench-reporter.ts'], ['list']],
  retries: 0,
  fullyParallel: false,
  use: {
    testIdAttribute: 'data-test',
    viewport: { width: 1000, height: 660 },
    // BENCH_PW_BROWSER=bundled launches the way a default install does: no
    // executablePath, so headless runs use Playwright's bundled Chrome
    // Headless Shell. Otherwise the pinned Chrome for Testing (or BENCH_CHROME).
    launchOptions: process.env.BENCH_PW_BROWSER === 'bundled' ? {} : {
      executablePath: process.env.BENCH_CHROME || CHROME_FOR_TESTING_157,
    },
    trace: (process.env.PW_TRACE || 'off') as TraceMode,
    video: (process.env.PW_VIDEO || 'off') as VideoMode,
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
})
