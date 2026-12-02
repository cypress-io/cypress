// Stands in for `whatwg-url` inside source-map, which only uses its `URL`
// export. source-map's browser build uses whatwg-url because older Chrome
// and Firefox parsed non-special schemes such as `webpack:///src/foo.ts`
// incorrectly. Every browser Cypress supports now follows the URL Standard
// for them, and whatwg-url would add tr46's IDNA mapping table to the bundle.
export const URL = globalThis.URL
