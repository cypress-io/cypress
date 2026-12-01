// Command line for the Chrome window that shows Playwright's UI mode.
//
// `playwright test --ui` normally opens this window itself (launchApp in
// playwright-core) over a CDP pipe the harness can't observe, using its own
// bundled Chromium. The benchmark serves UI mode with --ui-port instead and
// opens the window on the pinned Chrome for Testing build with exactly the
// arguments launchApp would use, plus a debugging port so the harness can see
// when the test list renders and when a run finishes.
//
// Copied from playwright-core 1.65.1: chromiumSwitches() and disabledFeatures
// in lib/server/electron/loader.js (source: packages/playwright-core/src/
// server/chromium/chromiumSwitches.ts), and launchApp2's args in
// lib/coreBundle.js. Playwright adds --no-sandbox because chromiumSandbox
// defaults to false.
const disabledFeatures = [
  'AvoidUnnecessaryBeforeUnloadCheckSync', 'DestroyProfileOnBrowserClose', 'HttpsUpgrades',
  'HttpsFirstBalancedModeAutoEnable', 'LensOverlay', 'MediaRouter', 'PaintHolding',
  'ThirdPartyStoragePartitioning', 'AvoidCorsURLLoaderRestartOnRedirect', 'TcpPortRandomizationWin',
  'OptimizationHints', 'NetworkTimeServiceQuerying', 'AimEnabled', 'PreconnectToSearch',
  'msForceBrowserSignIn', 'msEdgeUpdateLaunchServicesPreferredVersion',
]

const chromiumSwitches = [
  '--disable-field-trial-config', '--disable-background-networking', '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows', '--disable-back-forward-cache', '--disable-breakpad',
  '--disable-component-extensions-with-background-pages', '--disable-component-update',
  '--no-default-browser-check', '--disable-default-apps', '--disable-dev-shm-usage', '--disable-edgeupdater',
  '--disable-extensions', `--disable-features=${disabledFeatures.join(',')}`,
  '--enable-features=CDPScreenshotNewSurface,SkipListAccountsWithoutGaiaCookies', '--allow-pre-commit-input',
  '--disable-hang-monitor', '--disable-ipc-flooding-protection', '--disable-popup-blocking',
  '--disable-prompt-on-repost', '--disable-renderer-backgrounding', '--disable-updater-scheduler',
  '--force-color-profile=srgb', '--metrics-recording-only', '--no-first-run', '--password-store=basic',
  '--use-mock-keychain', '--no-service-autorun', '--disable-search-engine-choice-screen',
  '--unsafely-disable-devtools-self-xss-warnings', '--enable-unsafe-swiftshader',
  '--edge-skip-compat-layer-relaunch', '--disable-stack-profiler', '--disable-infobars', '--disable-sync',
  '--do-not-de-elevate',
]

export function playwrightUiChromeArgs ({ url, profileDir }) {
  return [
    ...chromiumSwitches,
    '--no-sandbox',
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    `--app=${url}`,
    '--test-type=',
    '--window-size=1280,800',
    '--window-position=100,100',
  ]
}
