import Bluebird from 'bluebird'
import { $Location } from '../../../cypress/location'
import _ from 'lodash'

// The AUT's origins, most likely first: the origin 'currentOrigin' stands for, and the ones
// isolation always clears. The legacy driver serves the runner on the AUT's origin.
async function getCurrentOrigins (Cypress: Cypress.Cypress): Promise<string[]> {
  // in unit specs Cypress has no cy
  const getAutOrigins = Cypress.cy?.driver.getAutOrigins

  return getAutOrigins ? await getAutOrigins() : [window.location.origin]
}

// undefined when there's no AUT origin to stand for, which the experimental driver can't know before a visit without a baseUrl
export async function getCurrentOrigin (Cypress: Cypress.Cypress): Promise<string | undefined> {
  return (await getCurrentOrigins(Cypress))[0]
}

export async function mapOrigins (Cypress: Cypress.Cypress, origins: string | string[]): Promise<string[]> {
  const getOrigins = Bluebird.map(
    ([] as string[]).concat(origins), async (origin) => {
      if (origin === '*') {
        return await getAllHtmlOrigins(Cypress)
      }

      if (origin === 'currentOrigin') {
        return await getCurrentOrigin(Cypress)
      }

      return $Location.create(origin).origin
    },
  )

  return _.uniq(_.compact(_.flatten(await getOrigins)))
}

export async function getRenderedHtmlOrigins (Cypress: Cypress.Cypress): Promise<string[]> {
  return _.keys(await Cypress.backend('get:rendered:html:origins'))
}

export async function withCurrentOrigins (Cypress: Cypress.Cypress, origins: string[]) {
  return _.uniq([...origins, ...await getCurrentOrigins(Cypress)])
}

export async function getAllHtmlOrigins (Cypress: Cypress.Cypress) {
  return withCurrentOrigins(Cypress, await getRenderedHtmlOrigins(Cypress))
}
