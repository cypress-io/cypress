import { inspect } from 'util'

export const errorMessage = (err: unknown): string => {
  if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') {
    return err.message
  }

  return typeof err === 'string' ? err : inspect(err)
}
