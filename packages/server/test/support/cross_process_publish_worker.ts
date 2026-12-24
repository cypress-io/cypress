/* eslint-disable no-console -- the worker reports errors on stderr */
import { publishStagingToFinal } from '../../lib/cloud/bundles/publish_staging_to_final'

const [staging, finalDir] = process.argv.slice(2)

if (!staging || !finalDir) {
  console.error('usage: cross_process_publish_worker.ts <staging> <finalDir>')
  process.exit(2)
}

publishStagingToFinal(staging, finalDir).then(
  () => process.exit(0),
  (err) => {
    console.error(err)
    process.exit(1)
  },
)
