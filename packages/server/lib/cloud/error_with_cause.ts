/**
 * Append an error's `cause` (its stack, code, errno, syscall, path, dest) to the
 * stack string, so a wrapped error's underlying failure survives crash reporting.
 * The result still contains raw paths; callers must `stripPath` it before reporting.
 */
export const stackWithCause = (error: Error): string => {
  const base = error.stack ?? error.message ?? 'Unknown stack'
  const cause = error.cause

  if (!cause || typeof cause !== 'object') {
    return base
  }

  const c: {
    message?: unknown
    stack?: unknown
    code?: unknown
    errno?: unknown
    syscall?: unknown
    path?: unknown
    dest?: unknown
  } = cause

  const lines: string[] = []

  if (typeof c.stack === 'string') {
    lines.push(c.stack)
  } else if (typeof c.message === 'string') {
    lines.push(c.message)
  }

  const meta = [
    c.code != null ? `code=${c.code}` : null,
    c.errno != null ? `errno=${c.errno}` : null,
    c.syscall != null ? `syscall=${c.syscall}` : null,
    c.path != null ? `path=${c.path}` : null,
    c.dest != null ? `dest=${c.dest}` : null,
  ].filter(Boolean).join(' ')

  if (meta) {
    lines.push(meta)
  }

  if (lines.length === 0) {
    return base
  }

  return `${base}\nCaused by: ${lines.join('\n')}`
}

const stringOrNumber = (value: unknown): string | number | undefined => {
  return typeof value === 'string' || typeof value === 'number' ? value : undefined
}

export const codeAndErrno = (error: Error & { code?: unknown, errno?: unknown }) => {
  return {
    code: stringOrNumber(error.code),
    errno: stringOrNumber(error.errno),
  }
}
