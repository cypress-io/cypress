/* eslint-disable no-console -- `console.assert` is the script's only assertion */
const add = (a: number, b: number) => {
  return a + b
}

console.assert(add(10, 2) === 12, '10 + 2 should be 12')
