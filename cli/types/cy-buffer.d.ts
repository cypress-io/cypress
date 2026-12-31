// buffer@6 types these methods with the `BigInt` wrapper interface and a
// `number` value, so `buf.readBigUInt64LE(0) + 1n` and
// `buf.writeBigUInt64LE(1n)` fail to compile. At runtime they read and write
// `bigint`s, and the writes return the next offset. TypeScript resolves these
// overloads before buffer's own.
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
