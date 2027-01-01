import path from 'path'
import cachedir from 'cachedir'
import untildify from 'untildify'

// Captured at module load, before ProjectBase.open() calls process.chdir() to the
// project root.
const initialCwd = process.cwd()

const dequote = (str: string): string => {
  if (str.length > 1 && str[0] === '"' && str[str.length - 1] === '"') {
    return str.slice(1, -1)
  }

  return str
}

const readEnvVar = (varName: string): string | undefined => {
  const candidates = [
    varName,
    `npm_config_${varName}`,
    `npm_config_${varName.toLowerCase()}`,
    `npm_package_config_${varName}`,
  ]

  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(process.env, candidate)) {
      const raw = process.env[candidate]

      if (raw === undefined) continue

      return dequote(raw.trim())
    }
  }

  return undefined
}

const readCacheRootOverride = (): string | undefined => readEnvVar('CYPRESS_CACHE_FOLDER')

export const hasCustomCacheFolder = (): boolean => Boolean(readCacheRootOverride())

export const resolveCypressCacheRoot = (): string => {
  const override = readCacheRootOverride()

  if (override) {
    return path.resolve(initialCwd, untildify(override))
  }

  return cachedir('Cypress')
}
