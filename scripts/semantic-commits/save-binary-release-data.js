const fs = require('fs')
const path = require('path')
const { getCurrentReleaseData } = require('./get-current-release-data')
const { getReleaseData } = require('./get-binary-release-data')
const checkedInBinaryVersion = require('../../package.json').version
const SENTINEL_VERSION = '0.0.0-development'

const saveReleaseData = async () => {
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

  const dirPath = path.join(path.sep, 'tmp', 'releaseData')

  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath)
  }

  fs.writeFileSync(path.join(dirPath, 'releaseData.json'), JSON.stringify(releaseData, null, 2))

  console.log('Release data saved to', path.join(dirPath, 'releaseData.json'))
}

if (require.main !== module) {
  module.exports.saveReleaseData = saveReleaseData

  return
}

(async () => {
  await saveReleaseData()
})()
