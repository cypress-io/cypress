// Mocha documents `currentRetry()` as public API, but @types/mocha declares it protected
export const currentRetry = (test: Mocha.Runnable): number => {
  return test['currentRetry']()
}
