/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('getCommonConfig', () => {
  const getPluginNames = async (nodeEnv: string) => {
    vi.stubEnv('NODE_ENV', nodeEnv)

    const { getCommonConfig } = await import('@packages/web-config/webpack.config.base')

    return getCommonConfig().plugins.map((plugin) => plugin.constructor.name)
  }

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defines NODE_ENV instead of using eval source maps in production', async () => {
    const names = await getPluginNames('production')

    expect(names).toContain('DefinePlugin')
    expect(names).not.toContain('EvalDevToolModulePlugin')
  })

  it('uses eval source maps in development', async () => {
    const names = await getPluginNames('development')

    expect(names).toContain('EvalDevToolModulePlugin')
    expect(names).not.toContain('DefinePlugin')
  })
})
