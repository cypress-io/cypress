// Stands in for `whatwg-url` inside source-map, which only uses its `URL`
// export. source-map's browser build uses whatwg-url because older browsers
// parsed non-special schemes such as `webpack:///src/foo.ts` incorrectly.
// Chrome and Edge 130+, Firefox 122+ and WebKit follow the URL Standard for
// them, and whatwg-url would add tr46's IDNA mapping table to the bundle.
// Older Chrome and Edge resolve some of these URLs wrongly or throw, and a
// spec whose source map hits that loses its code frames.
export const URL = globalThis.URL
