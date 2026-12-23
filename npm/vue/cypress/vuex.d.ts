// vuex 4's package.json "exports" has no "types" condition, so bundler
// resolution can't find the declarations it ships under types/. Its "./"
// folder export still reaches them by path.
declare module 'vuex' {
  export * from 'vuex/types/index.js'
  export { default } from 'vuex/types/index.js'
}
