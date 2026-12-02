#!/usr/bin/env node
// node make-variant.mjs <name> <patch>[,<patch>...]
// Copies variants/base as hard links, then replaces (never edits in place) the
// files each patch touches.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execSync } from 'node:child_process'

const [name, patchList] = process.argv.slice(2)
const root = `/home/user/bench/variants/${name}/Cypress/resources/app/packages`
const BUNDLE = `${root}/server/start-cypress.bundle.js`
const RUNNER = `${root}/runner/dist`
const APP = `${root}/app/dist`

execSync(`rm -rf /home/user/bench/variants/${name} && mkdir -p /home/user/bench/variants/${name} && cp -al /home/user/bench/variants/base/Cypress /home/user/bench/variants/${name}/Cypress`)

const replaceFile = (file, content) => {
  fs.rmSync(file)
  fs.writeFileSync(file, content)
}
const patchText = (file, from, to) => {
  const s = fs.readFileSync(file, 'utf8')
  const n = s.split(from).length - 1

  if (n !== 1) throw new Error(`${path.basename(file)}: expected 1 match, got ${n} for ${from.slice(0, 80)}`)
  replaceFile(file, s.replace(from, () => to))
}

const RUNNER_HANDLER = 'yqt.runner={handle(e,t){return(0,Sap.default)(e,encodeURI(e.params[0]??""),{root:(0,wap.getPathToDist)("runner")}).pipe(t)}}'
const NOT_SSE = 'Elp=i((e,t)=>e.headers.accept!=="text/event-stream"&&wga.default.filter(e,t),"notSSE")'

const patches = {
  // Lever 1a: serve /__cypress/runner/* uncompressed.
  nocomp: () => patchText(BUNDLE, NOT_SSE,
    'Elp=i((e,t)=>e.headers.accept!=="text/event-stream"&&!e.url.startsWith("/__cypress/runner/")&&wga.default.filter(e,t),"notSSE")'),

  // Lever 1b: serve build-time .br/.gz siblings when the client accepts them.
  // compression skips responses that already carry Content-Encoding.
  precomp: () => {
    for (const f of ['cypress_runner.js', 'cypress_runner.css', 'cypress_cross_origin_runner.js']) {
      const src = fs.readFileSync(`${RUNNER}/${f}`)

      fs.rmSync(`${RUNNER}/${f}.br`, { force: true })
      fs.rmSync(`${RUNNER}/${f}.gz`, { force: true })
      fs.writeFileSync(`${RUNNER}/${f}.br`, zlib.brotliCompressSync(src, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: src.length } }))
      fs.writeFileSync(`${RUNNER}/${f}.gz`, zlib.gzipSync(src, { level: 9 }))
    }
    patchText(BUNDLE, RUNNER_HANDLER,
      'yqt.runner={handle(e,t){let p=decodeURI(encodeURI(e.params[0]??"")),root=(0,wap.getPathToDist)("runner"),ae=String(e.headers["accept-encoding"]||""),fs=require("fs"),pa=require("path"),enc=null;' +
      'if(/\\bbr\\b/.test(ae)&&fs.existsSync(pa.join(root,p+".br")))enc="br";else if(/\\bgzip\\b/.test(ae)&&fs.existsSync(pa.join(root,p+".gz")))enc="gzip";' +
      'if(enc){t.setHeader("Vary","Accept-Encoding");t.setHeader("Content-Encoding",enc);t.setHeader("Content-Type",(p.endsWith(".css")?"text/css":"application/javascript")+"; charset=UTF-8");return(0,Sap.default)(e,encodeURI(p+(enc==="br"?".br":".gz")),{root}).pipe(t)}' +
      'return(0,Sap.default)(e,encodeURI(p),{root}).pipe(t)}}')
  },

  // Lever 2: swap in a minified bundle (terser output prepared beforehand).
  minify: () => {
    replaceFile(`${RUNNER}/cypress_runner.js`, fs.readFileSync('/home/user/bench/assets/cypress_runner.min.js'))
    replaceFile(`${RUNNER}/cypress_cross_origin_runner.js`, fs.readFileSync('/home/user/bench/assets/cypress_cross_origin_runner.min.js'))
  },
  // Lever 2, names kept: terser -c inline=false -m --keep-fnames --keep-classnames
  minifykn: () => {
    replaceFile(`${RUNNER}/cypress_runner.js`, fs.readFileSync('/home/user/bench/assets/cypress_runner.kn.js'))
    replaceFile(`${RUNNER}/cypress_cross_origin_runner.js`, fs.readFileSync('/home/user/bench/assets/cypress_cross_origin_runner.kn.js'))
  },
  minifyws: () => replaceFile(`${RUNNER}/cypress_runner.js`, fs.readFileSync('/home/user/bench/assets/cypress_runner.ws.js')),

  // Lever 3: static preload in the runner HTML, matching injectBundle's
  // dynamic <link rel=preload as=script> so the browser reuses the response.
  preload: () => patchText(`${APP}/index.html`, '<meta charset="utf-8" />',
    '<meta charset="utf-8" />\n  <link rel="preload" as="script" href="/__cypress/runner/cypress_runner.js">\n  <link rel="stylesheet" href="/__cypress/runner/cypress_runner.css">'),

  // Lever 3 as committed: the script preload alone, no stylesheet link.
  preloadjs: () => patchText(`${APP}/index.html`, '<meta charset="utf-8" />',
    '<meta charset="utf-8" />\n  <link rel="preload" as="script" href="/__cypress/runner/cypress_runner.js">'),

  // Lever 4 upper bound (breaks AUT cache isolation; measurement only): skip
  // Network.clearBrowserCache between specs.
  nowipe: () => patchText(BUNDLE, '["Network.clearBrowserCache",this.sendDebuggerCommandFn("Network.clearBrowserCache")],', ''),
}

for (const p of patchList.split(',')) {
  if (!patches[p]) throw new Error(`unknown patch ${p}`)
  patches[p]()
  console.log(`${name}: applied ${p}`)
}
