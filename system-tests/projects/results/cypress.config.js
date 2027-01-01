const fs = require('fs-extra')
const path = require('path')

// writes the results of the after:spec and after:run events to a file
// so they can be snapshotted by the outer test
const outputShard = (event, details) => {
  // JSON drops an undefined value, so record whether the key was there at all
  return fs.outputJson(path.resolve(__dirname, '_results', `shard-${event}.json`), { hasShard: 'shard' in details, shard: details.shard }, { spaces: 2 })
}

module.exports = {
  e2e: {
    setupNodeEvents (on) {
      on('before:run', (details) => {
        return outputShard('before-run', details)
      })

      on('after:spec', (spec, results) => {
        return fs.outputJson(path.resolve(__dirname, '_results', 'results-after-spec.json'), { spec, results }, { spaces: 2 })
      })

      on('after:run', async (results) => {
        await outputShard('after-run', results)

        return fs.outputJson(path.resolve(__dirname, '_results', 'results-after-run.json'), results, { spaces: 2 })
      })
    },
    supportFile: false,
  },
}
