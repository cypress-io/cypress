import $errUtils from '../../../cypress/error_utils'

// The cy.prompt Cloud bundle reads the AUT with the runner's same-origin tools, which can't reach a cross-origin AUT.
// Failing here also keeps the command from waiting on the bundle's download.
export default (Commands) => {
  Commands.addAll({
    prompt () {
      return $errUtils.throwErrByPath('prompt.promptExperimentalDriverUnsupported')
    },
  })
}
