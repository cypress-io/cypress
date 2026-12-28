import type { TapRunResult } from '../commands/run'
import { color, layout, titleLine } from './format'
import { runProgressBlock } from './status'

const pluginsBlock = (result: TapRunResult): string[][] => {
  return result.pluginsError ? [[color.warn(result.pluginsError)]] : []
}

// Without --wait the command requests a spec and returns immediately, so this
// acknowledges the request rather than reporting an outcome.
const renderRequested = (result: TapRunResult): string => {
  return layout([
    [titleLine(color.pending('●'), `${result.spec} is ${result.status}`)],
    ...pluginsBlock(result),
    [color.muted('use tap status to check progress')],
  ])
}

// With --wait the verdict can be minutes away, so the request is acknowledged as
// soon as it is made rather than leaving the terminal silent until then.
export const renderWaiting = (spec: string): string => {
  return `${layout([[titleLine(color.pending('●'), `${spec} is running`), color.muted('waiting for it to finish')]])}\n`
}

const renderVerdict = (result: TapRunResult): string => {
  return layout([
    runProgressBlock(result),
    ...(result.error ? [[color.fail(result.error)]] : []),
    ...pluginsBlock(result),
  ])
}

export const renderRunHuman = (result: TapRunResult): string => {
  return result.status === 'running' ? renderRequested(result) : renderVerdict(result)
}
