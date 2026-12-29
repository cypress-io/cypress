import { last } from 'lodash'

// strip everything but the file name to remove any sensitive
// data in the path
const pathRe = /'?(?:(?:\/|\\|[a-z]:\\)[^\s']+)+'?/gi
const pathSepRe = /[/\\]+/

export const stripPath = (text: string | undefined) => {
  return (text || '').replace(pathRe, (path) => {
    const fileName = last(path.split(pathSepRe)) || ''

    return `<stripped-path>${fileName}`
  })
}
