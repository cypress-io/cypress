import fs from 'fs'
import path from 'path'

const record = (file: string, line: string) => {
  fs.mkdirSync(path.join(__dirname, 'events'), { recursive: true })
  fs.appendFileSync(path.join(__dirname, 'events', file), `${line}\n`)
}

export default {
  e2e: {
    supportFile: false,
    video: false,
    setupNodeEvents (on, config) {
      const { workerIndex } = config

      on('before:run', async () => {
        record('before-run', String(workerIndex))
        await new Promise((resolve) => setTimeout(resolve, config.env.beforeRunDelayMs ?? 0))
        record('order', 'before:run finished')
      })
      on('after:run', () => record('after-run', String(workerIndex)))
      on('task', {
        recordSpec (spec: string) {
          record('specs', `${workerIndex} ${spec}`)
          record('order', `spec started on worker ${workerIndex}`)
          record('webpack', `${workerIndex} ${Object.keys(require.cache).some((file) => /[\\/]node_modules[\\/]webpack[\\/]/.test(file))}`)

          return workerIndex
        },
      })

      // returning a changed config is the common case, and it goes through the plugin config merge
      return { ...config, env: { ...config.env, workerIndex } }
    },
  },
}
