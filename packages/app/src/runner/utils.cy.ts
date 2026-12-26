import { getRunnerElement, RUNNER_ID } from './utils'

describe('runner/utils', () => {
  context('getRunnerElement', () => {
    afterEach(() => {
      document.getElementById(RUNNER_ID)?.remove()
    })

    it('returns the runner element', () => {
      const element = document.createElement('div')

      element.id = RUNNER_ID
      document.body.appendChild(element)

      expect(getRunnerElement()).to.eq(element)
    })

    it('throws when the runner element is missing', () => {
      expect(() => getRunnerElement()).to.throw(`Expected runner element with #${RUNNER_ID} but did not find it.`)
    })
  })
})
