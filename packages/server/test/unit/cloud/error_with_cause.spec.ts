import { describe, expect, it } from 'vitest'
import { codeAndErrno } from '../../../lib/cloud/error_with_cause'

describe('codeAndErrno', () => {
  it('returns the code and errno of a system error', () => {
    const error = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM', errno: -4048 })

    expect(codeAndErrno(error)).toStrictEqual({ code: 'EPERM', errno: -4048 })
  })

  it('leaves out a code or errno that is not a string or number', () => {
    const error = Object.assign(new Error('Request failed'), { code: { status: 'UNAVAILABLE' }, errno: null })

    expect(codeAndErrno(error)).toStrictEqual({ code: undefined, errno: undefined })
  })
})
