#!/bin/bash
# Builds Koma for Linux on a Linux computer with Node: linux/build/out/Koma-<version>-linux.AppImage and .deb
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
out=linux/build
mkdir -p $out

# The same server and interface as in the Android apps.
if [ ! -d $out/nodejs-project ]; then
  (cd servers/anivault-scraper && npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev --no-audit --no-fund)
  node android/sync-assets.mjs
  cp -R android/app/build/generated/komaAssets/nodejs-project $out/
  # The public sign-in addresses and the dub index are not in the repository; the released app has them.
  gh release download --repo Braedennn/Koma-Stream --pattern '*-phone.apk' --output $out/phone.apk --clobber
  unzip -qo $out/phone.apk 'assets/nodejs-project/koma/auth.json' 'assets/nodejs-project/koma/server/data/*' -d $out/apk
  cp -R $out/apk/assets/nodejs-project/koma/. $out/nodejs-project/koma/
  rm -r $out/apk $out/phone.apk
fi

cp assets/splash.html linux/splash.html
cp assets/icon-256.png linux/icon.png
cd linux
npm ci --no-audit --no-fund
npx electron-builder --linux --x64 --publish never -c.extraMetadata.version="$version"
test -f build/out/linux-unpacked/resources/nodejs-project/anivault/node_modules/axios/package.json
ls -lh build/out/*.AppImage build/out/*.deb
