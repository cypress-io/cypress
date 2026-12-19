import { expect, it, describe, beforeEach, vi } from 'vitest'
import EventEmitter from 'events'
import path from 'path'
import debug from 'debug'
import { IgnorePlugin } from 'webpack'
import type { WebpackDevServerConfig } from '../src/devServer'
import { CYPRESS_WEBPACK_ENTRYPOINT, makeWebpackConfig } from '../src/makeWebpackConfig'
import { createModuleMatrixResult } from './test-helpers/createModuleMatrixResult'
import { BundleAnalyzerPlugin } from 'webpack-bundle-analyzer'

const WEBPACK_DEV_SERVER_VERSIONS: (5)[] = [5]

describe('makeWebpackConfig', () => {
  it('ignores userland webpack `output.publicPath` and `devServer.overlay` with webpack-dev-server v5', async () => {
    const devServerConfig: WebpackDevServerConfig = {
      specs: [],
      cypressConfig: {
        isTextTerminal: false,
        projectRoot: '.',
        supportFile: '/support.js',
        devServerPublicPathRoute: '/test-public-path', // This will be overridden by makeWebpackConfig.ts
      } as Cypress.PluginConfigOptions,
      webpackConfig: {
        output: {
          publicPath: '/this-will-be-ignored',
        },
        devServer: {
          client: {
            progress: false,
            overlay: true, // This will be overridden by makeWebpackConfig.ts
          },
        },
        optimization: {
          emitOnErrors: false, // This will be overridden by makeWebpackConfig.ts
        },
        devtool: 'eval', // This will be overridden by makeWebpackConfig.ts
      },
      devServerEvents: new EventEmitter(),
    }
    const actual = await makeWebpackConfig({
      devServerConfig,
      sourceWebpackModulesResult: createModuleMatrixResult({
        webpack: 5,
        webpackDevServer: 5,
      }),
    })

    // plugins contain circular deps which cannot be serialized in a snapshot.
    // instead just compare the name and order of the plugins.
    ;(actual as any).plugins = actual.plugins.map((p) => p.constructor.name)

    // these will include paths from the user's local file system, so we should not include them the snapshot
    delete actual.output.path
    delete actual.entry

    expect(actual.output.publicPath).toEqual('/test-public-path/')
    expect(actual).toMatchSnapshot()
  })

  WEBPACK_DEV_SERVER_VERSIONS.forEach((VERSION) => {
    describe(`webpack-dev-server: v${VERSION}`, () => {
      it(`removes entrypoint from merged webpackConfig`, async () => {
        const devServerConfig: WebpackDevServerConfig = {
          specs: [],
          cypressConfig: {
            projectRoot: '.',
            devServerPublicPathRoute: '/test-public-path',
          } as Cypress.PluginConfigOptions,
          webpackConfig: {
            entry: { main: 'src/index.js' },
          },
          devServerEvents: new EventEmitter(),
        }
        const actual = await makeWebpackConfig({
          devServerConfig,
          sourceWebpackModulesResult: createModuleMatrixResult({
            webpack: VERSION,
            webpackDevServer: VERSION,
          }),
        })

        expect(actual.entry).toEqual(CYPRESS_WEBPACK_ENTRYPOINT)
      })

      it(`removes entrypoint from merged webpackConfig`, async () => {
        const devServerConfig: WebpackDevServerConfig = {
          specs: [],
          cypressConfig: {
            projectRoot: '.',
            devServerPublicPathRoute: '/test-public-path',
          } as Cypress.PluginConfigOptions,
          webpackConfig: {
            entry: { main: 'src/index.js' },
          },
          devServerEvents: new EventEmitter(),
        }
        const actual = await makeWebpackConfig({
          devServerConfig,
          sourceWebpackModulesResult: createModuleMatrixResult({
            webpack: VERSION,
            webpackDevServer: VERSION,
          }),
        })

        expect(actual.entry).toEqual(CYPRESS_WEBPACK_ENTRYPOINT)
      })

      it(`preserves entrypoint from merged webpackConfig if framework = angular`, async () => {
        const devServerConfig: WebpackDevServerConfig = {
          specs: [],
          cypressConfig: {
            projectRoot: '.',
            devServerPublicPathRoute: '/test-public-path',
          } as Cypress.PluginConfigOptions,
          webpackConfig: {
            entry: { main: 'src/index.js' },
          },
          devServerEvents: new EventEmitter(),
          framework: 'angular',
        }
        const actual = await makeWebpackConfig({
          devServerConfig,
          sourceWebpackModulesResult: createModuleMatrixResult({
            webpack: VERSION,
            webpackDevServer: VERSION,
          }),
        })

        expect(actual.entry).toEqual({
          main: 'src/index.js',
          'cypress-entry': CYPRESS_WEBPACK_ENTRYPOINT,
        })
      })

      describe('config resolution', () => {
        it('with <project-root>/webpack.config.js', async () => {
          const devServerConfig: WebpackDevServerConfig = {
            specs: [],
            cypressConfig: {
              projectRoot: path.join(__dirname, 'fixtures'),
              devServerPublicPathRoute: '/test-public-path', // This will be overridden by makeWebpackConfig.ts
            } as Cypress.PluginConfigOptions,
            devServerEvents: new EventEmitter(),
          }

          const actual = await makeWebpackConfig({
            devServerConfig,
            sourceWebpackModulesResult: createModuleMatrixResult({
              webpack: 5,
              webpackDevServer: VERSION,
            }),
          })

          expect(actual.plugins.map((p) => p.constructor.name).sort()).toEqual(
            ['CypressCTWebpackPlugin', 'FromWebpackConfigFile', 'HtmlWebpackPlugin'],
          )
        })

        it('with component.devServer.webpackConfig', async () => {
          class FromInlineWebpackConfig {
            apply () {}
          }

          const devServerConfig: WebpackDevServerConfig = {
            specs: [],
            cypressConfig: {
              projectRoot: path.join(__dirname, 'fixtures'),
              devServerPublicPathRoute: '/test-public-path', // This will be overridden by makeWebpackConfig.ts
            } as Cypress.PluginConfigOptions,
            devServerEvents: new EventEmitter(),
            webpackConfig: {
              plugins: [new FromInlineWebpackConfig()],
            },
          }

          const actual = await makeWebpackConfig({
            devServerConfig,
            sourceWebpackModulesResult: createModuleMatrixResult({
              webpack: 5,
              webpackDevServer: VERSION,
            }),
          })

          expect(actual.plugins.map((p) => p.constructor.name).sort()).toEqual(
            ['CypressCTWebpackPlugin', 'FromInlineWebpackConfig', 'HtmlWebpackPlugin'],
          )
        })

        it('calls webpackConfig if it is a function, passing in the base config', async () => {
          const testPlugin = new IgnorePlugin({
            contextRegExp: /aaa/,
            resourceRegExp: /bbb/,
          })

          const modifyConfig = vi.fn().mockImplementation(async () => {
            return {
              plugins: [testPlugin],
            }
          })

          const devServerConfig: WebpackDevServerConfig = {
            specs: [],
            cypressConfig: {
              isTextTerminal: false,
              projectRoot: '.',
              supportFile: '/support.js',
              devServerPublicPathRoute: '/test-public-path', // This will be overridden by makeWebpackConfig.ts
            } as Cypress.PluginConfigOptions,
            webpackConfig: modifyConfig,
            devServerEvents: new EventEmitter(),
          }

          const actual = await makeWebpackConfig({
            devServerConfig,
            sourceWebpackModulesResult: createModuleMatrixResult({
              webpack: VERSION,
              webpackDevServer: VERSION,
            }),
          })

          expect(actual.plugins).toHaveLength(3)
          expect(modifyConfig).toHaveBeenCalled()
          // merged plugins get added at the top of the chain by default
          // should be merged, not overriding existing plugins
          expect(actual.plugins[0].constructor.name).toEqual('IgnorePlugin')
          expect(actual.plugins[1].constructor.name).toEqual('HtmlWebpackPlugin')
          expect(actual.plugins[2].constructor.name).toEqual('CypressCTWebpackPlugin')
        })
      })
    })
  })

  describe('file watching', () => {
    const sourceWebpackModulesResult = createModuleMatrixResult({
      webpack: 5,
      webpackDevServer: 5,
    })
    const projectRoot = '/Users/janelane/app'
    const outputFolders = {
      screenshotsFolder: `${projectRoot}/cypress/screenshots`,
      videosFolder: `${projectRoot}/cypress/videos`,
      downloadsFolder: `${projectRoot}/cypress/downloads`,
    }
    let devServerConfig: WebpackDevServerConfig

    const watchIgnored = async (webpackConfig: WebpackDevServerConfig['webpackConfig'] = {}) => {
      const actual = await makeWebpackConfig({
        devServerConfig: { ...devServerConfig, webpackConfig },
        sourceWebpackModulesResult,
      })

      return actual.watchOptions?.ignored
    }

    beforeEach(() => {
      devServerConfig = {
        specs: [],
        cypressConfig: {
          projectRoot,
          devServerPublicPathRoute: '/test-public-path',
          ...outputFolders,
        } as Cypress.PluginConfigOptions,
        devServerEvents: new EventEmitter(),
      }
    })

    describe('run mode', () => {
      beforeEach(() => {
        devServerConfig.cypressConfig.isTextTerminal = true
      })

      it('ignores every file', async () => {
        expect(await watchIgnored()).toEqual('**/*')
      })

      it('ignores every file with justInTimeCompile', async () => {
        devServerConfig.cypressConfig.justInTimeCompile = true

        expect(await watchIgnored()).toEqual('**/*')
      })

      it('replaces the user\'s watchOptions.ignored', async () => {
        expect(await watchIgnored({ watchOptions: { ignored: ['**/node_modules'] } })).toEqual('**/*')
      })
    })

    describe('open mode', () => {
      beforeEach(() => {
        devServerConfig.cypressConfig.isTextTerminal = false
      })

      it('ignores the screenshots, videos and downloads folders', async () => {
        const ignored = await watchIgnored() as RegExp

        expect(ignored).toBeInstanceOf(RegExp)
        expect(ignored.test(`${projectRoot}/cypress/screenshots`)).toBe(true)
        expect(ignored.test(`${projectRoot}/cypress/screenshots/Button.cy.tsx/renders (failed).png`)).toBe(true)
        expect(ignored.test(`${projectRoot}/cypress/videos/Button.cy.tsx.mp4`)).toBe(true)
        expect(ignored.test(`${projectRoot}/cypress/downloads/invoice.pdf`)).toBe(true)
        expect(ignored.test(`${projectRoot}/cypress/screenshots-archive/Button.png`)).toBe(false)
        expect(ignored.test(`${projectRoot}/cypress/support/component.ts`)).toBe(false)
        expect(ignored.test(`${projectRoot}/src/components/Button.tsx`)).toBe(false)
      })

      it('matches folders that contain regexp characters literally', async () => {
        devServerConfig.cypressConfig.screenshotsFolder = `${projectRoot}/cypress/shots (1)+`
        devServerConfig.cypressConfig.videosFolder = false
        devServerConfig.cypressConfig.downloadsFolder = undefined

        const ignored = await watchIgnored() as RegExp

        expect(ignored.test(`${projectRoot}/cypress/shots (1)+/Button.png`)).toBe(true)
        expect(ignored.test(`${projectRoot}/cypress/shots 1/Button.png`)).toBe(false)
      })

      it('appends the folders to a user glob', async () => {
        expect(await watchIgnored({ watchOptions: { ignored: '**/node_modules' } })).toEqual([
          '**/node_modules',
          outputFolders.screenshotsFolder,
          outputFolders.videosFolder,
          outputFolders.downloadsFolder,
        ])
      })

      it('appends the folders to a user array without duplicating its entries', async () => {
        expect(await watchIgnored({ watchOptions: { ignored: ['**/node_modules', '**/.git'] } })).toEqual([
          '**/node_modules',
          '**/.git',
          outputFolders.screenshotsFolder,
          outputFolders.videosFolder,
          outputFolders.downloadsFolder,
        ])
      })

      it('combines the folders with a user RegExp', async () => {
        const ignored = await watchIgnored({ watchOptions: { ignored: /node_modules/i } }) as RegExp

        expect(ignored).toBeInstanceOf(RegExp)
        expect(ignored.flags).toEqual('i')
        expect(ignored.test(`${projectRoot}/Node_Modules/react/index.js`)).toBe(true)
        expect(ignored.test(`${projectRoot}/cypress/videos/Button.cy.tsx.mp4`)).toBe(true)
        expect(ignored.test(`${projectRoot}/src/components/Button.tsx`)).toBe(false)
      })

      it('replaces glob characters in folders appended to a user glob', async () => {
        devServerConfig.cypressConfig.screenshotsFolder = '/Users/janelane/[work]/app/cypress/screenshots'
        devServerConfig.cypressConfig.videosFolder = '/Users/janelane/{client,server}/app/cypress/videos'
        devServerConfig.cypressConfig.downloadsFolder = '/Users/janelane/shots (1)+/app/cypress/downloads'

        expect(await watchIgnored({ watchOptions: { ignored: '**/node_modules' } })).toEqual([
          '**/node_modules',
          '/Users/janelane/?work?/app/cypress/screenshots',
          '/Users/janelane/?client,server?/app/cypress/videos',
          '/Users/janelane/shots (1)+/app/cypress/downloads',
        ])
      })

      it('converts Windows separators to forward slashes', async () => {
        devServerConfig.cypressConfig.screenshotsFolder = 'C:\\Users\\janelane\\app\\cypress\\screenshots'
        devServerConfig.cypressConfig.videosFolder = false
        devServerConfig.cypressConfig.downloadsFolder = false

        expect(await watchIgnored({ watchOptions: { ignored: '**/node_modules' } })).toEqual([
          '**/node_modules',
          'C:/Users/janelane/app/cypress/screenshots',
        ])
      })

      it('skips disabled folders', async () => {
        devServerConfig.cypressConfig.screenshotsFolder = false
        devServerConfig.cypressConfig.videosFolder = undefined

        expect(await watchIgnored({ watchOptions: { ignored: ['**/node_modules'] } })).toEqual([
          '**/node_modules',
          outputFolders.downloadsFolder,
        ])
      })

      it('leaves watching untouched when every folder is disabled', async () => {
        devServerConfig.cypressConfig.screenshotsFolder = false
        devServerConfig.cypressConfig.videosFolder = false
        devServerConfig.cypressConfig.downloadsFolder = false

        expect(await watchIgnored()).toBeUndefined()
        expect(await watchIgnored({ watchOptions: { ignored: /node_modules/ } })).toEqual(/node_modules/)
      })
    })
  })

  // Gives users a diagnostic output with webpack-bundle-analyzer to get a visible representation of their webpack bundle, which they can send to us
  // to give us an idea what issues they may be experiencing
  describe('enables webpack-bundle-analyzer if DEBUG=cypress-verbose:webpack-dev-server:bundle-analyzer is set', async () => {
    const WEBPACK_VERSIONS: (5)[] = [5]

    beforeEach(() => {
      debug.enable('cypress-verbose:webpack-dev-server:bundle-analyzer')
    })

    afterEach(() => {
      debug.disable()
    })

    WEBPACK_VERSIONS.forEach((version) => {
      it(`works for webpack v${version}`, async () => {
        const actual = await makeWebpackConfig({
          devServerConfig: {
            specs: [],
            cypressConfig: {
              projectRoot: '.',
              devServerPublicPathRoute: '/test-public-path',
              baseUrl: null,
            } as Cypress.PluginConfigOptions,
            webpackConfig: {
              entry: { main: 'src/index.js' },
            },
            devServerEvents: new EventEmitter(),
          },
          sourceWebpackModulesResult: createModuleMatrixResult({
            webpack: version,
            webpackDevServer: version,
          }),
        })

        expect(actual.plugins).toHaveLength(3)
        expect(actual.plugins[2]).toBeInstanceOf(BundleAnalyzerPlugin)
      })
    })
  })
})
