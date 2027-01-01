import Debug from 'debug'
import Bluebird from 'bluebird'
import * as capture from '../../capture'
import * as errors from '../../errors'

const debug = Debug('cypress:server:cloud:artifacts:background')

const MAX_UPLOAD_JOBS_IN_FLIGHT = 2

// Bluebird 3.7 takes `asyncHooks`, but the pinned @types/bluebird predates it
const configureBluebird: (options: Parameters<typeof Bluebird.config>[0] & { asyncHooks?: boolean }) => void = Bluebird.config

/**
 * Makes each Bluebird callback run in the async context it was registered in.
 * Bluebird runs every callback from one shared queue, so otherwise the running
 * spec's callbacks can run inside an upload job's redirect and print into that
 * job's output. Callbacks registered before this is called stay unbound, so
 * call it before a recorded run sets anything up.
 */
export const bindBluebirdCallbacksToTheirContext = () => {
  configureBluebird({ asyncHooks: true })
}

type UploadJob = {
  output: capture.OutputBuffer
  done: boolean
  finished: Promise<void>
}

/**
 * Runs each spec's uploads while later specs run. What a job prints is kept
 * out of the terminal and out of the running spec's captured stdout, and is
 * printed by `printFinished` or `drain`, in the order the jobs started.
 */
export class BackgroundUploads {
  // started and not yet printed, oldest first
  private jobs: UploadJob[] = []

  /**
   * Starts `job` once fewer than MAX_UPLOAD_JOBS_IN_FLIGHT jobs are running,
   * and resolves as soon as it has started. `job` receives the buffer its
   * output goes to.
   */
  async start (job: (output: capture.OutputBuffer) => Promise<unknown>) {
    let running = this.running()

    while (running.length >= MAX_UPLOAD_JOBS_IN_FLIGHT) {
      debug('waiting for one of %d upload jobs to finish', running.length)
      await Promise.race(running.map(({ finished }) => finished))
      running = this.running()
    }

    const output = new capture.OutputBuffer()
    const entry: UploadJob = { output, done: false, finished: Promise.resolve() }

    entry.finished = capture.redirect(output, async () => {
      try {
        await job(output)
      } catch (err) {
        debug('upload job failed %o', err)
        errors.warning('CLOUD_CANNOT_UPLOAD_ARTIFACTS', err)
      }
    }).finally(() => {
      entry.done = true
      output.close()
    })

    this.jobs.push(entry)
  }

  /**
   * Prints the output of the jobs that have finished, stopping at the first
   * one still running so that output stays in start order.
   */
  printFinished () {
    let job = this.jobs[0]

    while (job?.done) {
      this.jobs.shift()
      capture.writeToTerminal(job.output.toString())
      job = this.jobs[0]
    }
  }

  async drain () {
    await Promise.all(this.jobs.map(({ finished }) => finished))
    this.printFinished()
  }

  private running () {
    return this.jobs.filter(({ done }) => !done)
  }
}
