#!/bin/bash
set -e # exit on error

PLATFORM=$(node -p 'process.platform')
if [[ $PLATFORM != "linux" && $PLATFORM != "darwin" ]]; then
  echo "Currently, create-stable-npm-package is only supported on Linux and MacOS."
  echo "See https://github.com/cypress-io/cypress/pull/20296#discussion_r817115583"
  exit 1
fi

if [[ ! $1 ]]; then
  echo "publish-npm-package takes the .tgz URL as the first argument"
  exit 1
fi

if [[ $1 != *"linux-x64"* ]]; then
  echo "Only publish the 'linux-x64' .tgz. A non-linux-x64 .tgz was passed."
  exit 1
fi

set -x # log commands

TGZ_URL=$1
PREPROD_TGZ_PATH=/tmp/cypress-preprod.tgz
UNPACKED_PATH=/tmp/unpacked-cypress
PROD_TGZ_PATH=/tmp/cypress-prod.tgz

echo "Downloading tgz from TGZ_URL=$TGZ_URL"
curl $TGZ_URL -o $PREPROD_TGZ_PATH

echo "Untarring PREPROD_TGZ_PATH=$PREPROD_TGZ_PATH"
rm -rf $UNPACKED_PATH || true
mkdir $UNPACKED_PATH
tar -xzvf $PREPROD_TGZ_PATH -C $UNPACKED_PATH

export PKG_JSON_PATH=$UNPACKED_PATH/package/package.json

echo "Patching stable: true to package.json"
node <<EOF
  const fs = require('fs')
  const pkg = require("$PKG_JSON_PATH")
  pkg.buildInfo.stable = true
  const json = JSON.stringify(pkg, null, 2)
  fs.writeFileSync("$PKG_JSON_PATH", json)
EOF

echo "New package.json:"
cat $UNPACKED_PATH/package/package.json

echo "Tarring..."
cd $UNPACKED_PATH
# macOS tar otherwise stores each file's extended attributes, such as
# com.apple.provenance, as binary PAX headers. pnpm 12.24+ refuses to extract
# a tarball with those headers.
if [[ $PLATFORM == "darwin" ]]; then
  COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -czvf $PROD_TGZ_PATH *
else
  tar -czvf $PROD_TGZ_PATH *
fi

set +x

echo "Checking PROD_TGZ_PATH=$PROD_TGZ_PATH for headers package managers reject"
node - "$PROD_TGZ_PATH" <<'EOF'
  const fs = require('fs')
  const zlib = require('zlib')

  const tgzPath = process.argv[2]
  const data = zlib.gunzipSync(fs.readFileSync(tgzPath))
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const field = (header, start, end) => header.subarray(start, end).toString('latin1').replace(/\0.*$/s, '').trim()
  const problems = []

  for (let offset = 0; offset + 512 <= data.length;) {
    const header = data.subarray(offset, offset + 512)

    if (header.every((byte) => byte === 0)) break

    const size = parseInt(field(header, 124, 136) || '0', 8)
    const type = String.fromCharCode(header[156])
    const name = field(header, 0, 100)

    if (type === 'x' || type === 'g') {
      let records

      try {
        records = utf8.decode(data.subarray(offset + 512, offset + 512 + size))
      } catch {
        problems.push(`${name}: PAX header is not UTF-8`)
      }

      if (records?.includes('\0')) problems.push(`${name}: PAX header contains a NUL byte`)

      if (records && /^\d+ [^=]*xattr/m.test(records)) problems.push(`${name}: PAX header stores extended attributes`)
    }

    offset += 512 + Math.ceil(size / 512) * 512
  }

  if (problems.length) {
    console.error(`${tgzPath} has ${problems.length} PAX header problem(s), first few:\n  ${problems.slice(0, 5).join('\n  ')}`)
    process.exit(1)
  }
EOF

echo "Prod NPM package built at:"
echo "  $PROD_TGZ_PATH"