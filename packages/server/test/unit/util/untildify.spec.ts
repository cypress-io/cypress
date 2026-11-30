import { afterEach, describe, expect, it, vi } from 'vitest'
import os from 'os'

import { untildify } from '../../../lib/util/untildify'

describe('lib/util/untildify', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('replaces a lone ~ with the home directory', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/maria.garcia')

    expect(untildify('~')).toBe('/home/maria.garcia')
  })

  it('replaces a leading ~/ with the home directory', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/maria.garcia')

    expect(untildify('~/.cache/Cypress')).toBe('/home/maria.garcia/.cache/Cypress')
  })

  it('replaces a leading ~\\ with the home directory (Windows)', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('C:\\Users\\maria.garcia')

    expect(untildify('~\\AppData\\Local\\Cypress\\Cache')).toBe('C:\\Users\\maria.garcia\\AppData\\Local\\Cypress\\Cache')
  })

  it('leaves ~user paths unchanged', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/maria.garcia')

    expect(untildify('~jordan/.cache/Cypress')).toBe('~jordan/.cache/Cypress')
  })

  it('leaves a ~ that is not at the start unchanged', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/maria.garcia')

    expect(untildify('/srv/ci/~/.cache/Cypress')).toBe('/srv/ci/~/.cache/Cypress')
  })

  it('leaves the path unchanged when the home directory is empty', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('')

    expect(untildify('~/.cache/Cypress')).toBe('~/.cache/Cypress')
  })

  // Not a realistic home directory: `$&` is a String#replace pattern, so this
  // checks the home directory is inserted literally.
  it('inserts a home directory containing $& literally', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/$&')

    expect(untildify('~/.cache/Cypress')).toBe('/home/$&/.cache/Cypress')
  })
})
