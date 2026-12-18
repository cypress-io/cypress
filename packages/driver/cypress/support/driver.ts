// The one place driver specs learn which driver the run uses. CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER
// turns the experimental driver on for the whole run, which shows up as the internal
// `experimentalDriver` config key, so no per-suite or per-test config can switch it.
export const isExperimentalDriver = (): boolean => {
  return Cypress.config('experimentalDriver' as keyof Cypress.Config) === true
}

interface DriverBodies<T> {
  legacy: () => T
  experimental: () => T
}

// Runs the body for the driver this run uses. The two bodies test the same behavior, each in the
// way that driver allows, so a test keeps its coverage under both.
export const byDriver = <T>({ legacy, experimental }: DriverBodies<T>): T => {
  return isExperimentalDriver() ? experimental() : legacy()
}

// NOTE: for behavior only one driver has, such as cy.origin or what a command yields, where
// the other driver either has no such behavior or covers it in a spec of its own. Each run
// reports the other driver's tests as pending.
export const itLegacyDriverOnly = isExperimentalDriver() ? it.skip : it

export const itExperimentalDriverOnly = isExperimentalDriver() ? it : it.skip

export const describeLegacyDriverOnly = isExperimentalDriver() ? describe.skip : describe

export const describeExperimentalDriverOnly = isExperimentalDriver() ? describe : describe.skip
