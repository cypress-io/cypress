const fs = require('fs')
const path = require('path')
const { parseArgs } = require('util')
const { getCurrentReleaseData } = require('./get-current-release-data')
const { getReleaseData } = require('./get-binary-release-data')
const checkedInBinaryVersion = require('../../package.json').version
const SENTINEL_VERSION = '0.0.0-development'

const saveReleaseData = async ({ out = path.join(path.sep, 'tmp', 'releaseData') } = {}) => {
  const latestReleaseInfo = await getCurrentReleaseData()
  const hasVersionBump = checkedInBinaryVersion !== SENTINEL_VERSION &&
    !latestReleaseInfo.versions.includes(checkedInBinaryVersion) // account for branches behind develop

  if (process.env.CIRCLECI) {
    console.log({ checkedInBinaryVersion })

    if (process.env.CIRCLE_BRANCH !== 'develop' && !/^release\/\d+\.\d+\.\d+$/.test(process.env.CIRCLE_BRANCH) && !/^v\d+$/.test(process.env.CIRCLE_BRANCH) && !hasVersionBump) {
      console.log('Only gather release data for develop, a release branch or any branch that bumped to the Cypress version in the package.json.')

      return
    }
  }

  const releaseData = await getReleaseData(latestReleaseInfo)

  await fs.promises.mkdir(out, { recursive: true })
  await fs.promises.writeFile(path.join(out, 'releaseData.json'), JSON.stringify(releaseData, null, 2))

  console.log('Release data saved to', path.join(out, 'releaseData.json'))
}

if (require.main !== module) {
  module.exports.saveReleaseData = saveReleaseData

  return
}

(async () => {
  const { values } = parseArgs({ options: { out: { type: 'string' } } })

  await saveReleaseData(values)
})()
