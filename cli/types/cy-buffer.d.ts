// `buf.readBigUInt64LE(0)` is typed by buffer@6 as the `BigInt` wrapper
// interface, so `buf.readBigUInt64LE(0) + 1n` fails to compile, and
// `buf.writeBigUInt64LE(1n)` is rejected because it types `value` as a number.
// At runtime the reads return a `bigint`, the writes take one and return the
// next offset, and `offset` defaults to 0. These overloads are resolved before
// buffer's own.
export {}

declare module 'buffer/' {
  interface Buffer {
    readBigUInt64LE(offset?: number): bigint
    readBigUInt64BE(offset?: number): bigint
    readBigInt64LE(offset?: number): bigint
    readBigInt64BE(offset?: number): bigint
    writeBigUInt64LE(value: bigint, offset?: number): number
    writeBigUInt64BE(value: bigint, offset?: number): number
    writeBigInt64LE(value: bigint, offset?: number): number
    writeBigInt64BE(value: bigint, offset?: number): number
  }
}
