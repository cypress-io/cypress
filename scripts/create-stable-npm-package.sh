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

echo "Packing..."
# npm pack writes the same archive whichever OS and tar the releaser has:
# root owner, a fixed mtime and no extended attributes. A system tar records
# the releaser's own file metadata, and on macOS that includes binary
# com.apple.provenance headers, which pnpm 12.24+ refuses to extract.
PACK_DIR=$(mktemp -d)
(cd $UNPACKED_PATH/package && npm pack --ignore-scripts --pack-destination $PACK_DIR)
mv $PACK_DIR/*.tgz $PROD_TGZ_PATH
rmdir $PACK_DIR

set +x

echo "Checking PROD_TGZ_PATH=$PROD_TGZ_PATH for headers package managers reject"
node - "$PROD_TGZ_PATH" <<'EOF'
  const fs = require('fs')
  const zlib = require('zlib')

  const tgzPath = process.argv[2]
  const data = zlib.gunzipSync(fs.readFileSync(tgzPath))
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const field = (header, start, end) => header.subarray(start, end).toString('latin1').replace(/\0.*$/s, '').trim()
  // The PAX keys npm writes. Anything else, such as SCHILY.xattr.* or
  // RHT.security.selinux, is metadata from the machine that built the archive.
  const allowedPaxKeys = new Set(['path', 'linkpath', 'size', 'mtime', 'uid', 'gid', 'uname', 'gname'])
  const problems = []

  for (let offset = 0; offset + 512 <= data.length;) {
    const header = data.subarray(offset, offset + 512)

    if (header.every((byte) => byte === 0)) break

    const size = parseInt(field(header, 124, 136) || '0', 8)
    const type = String.fromCharCode(header[156])
    const name = field(header, 0, 100)
    const body = data.subarray(offset + 512, offset + 512 + size)

    // x/g are PAX records; L/K are GNU tar's long path and link names, which
    // end in a NUL terminator.
    if (['x', 'g', 'L', 'K'].includes(type)) {
      const kind = type === 'x' || type === 'g' ? 'PAX header' : 'GNU long name'
      let text

      try {
        text = utf8.decode(type === 'L' || type === 'K' ? body.subarray(0, body.indexOf(0) === -1 ? body.length : body.indexOf(0)) : body)
      } catch {
        problems.push(`${name}: ${kind} is not UTF-8`)
      }

      if (text?.includes('\0')) problems.push(`${name}: ${kind} contains a NUL byte`)

      if (text && kind === 'PAX header') {
        for (const [, key] of text.matchAll(/^\d+ ([^=]*)=/gm)) {
          if (!allowedPaxKeys.has(key)) problems.push(`${name}: PAX header sets ${key}`)
        }
      }
    }

    offset += 512 + Math.ceil(size / 512) * 512
  }

  if (problems.length) {
    console.error(`${tgzPath} has ${problems.length} header problem(s), first few:\n  ${problems.slice(0, 5).join('\n  ')}`)
    process.exit(1)
  }
EOF

echo "Prod NPM package built at:"
echo "  $PROD_TGZ_PATH"