#!/bin/bash
# Builds Koma for iPhone on a Mac with Xcode, Node and xcodegen: ios/build/Koma-<version>.ipa
# With "simulator" it builds the version for the iPhone simulator instead.
# The IPA is unsigned: AltStore or Sideloadly signs it with your own Apple ID.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
out=ios/build
mkdir -p $out

# Node for iOS, from the same release as the Android apps.
if [ ! -d $out/NodeMobile.xcframework ]; then
  curl -fsSL -o $out/node.tgz https://registry.npmjs.org/nodejs-mobile-react-native/-/nodejs-mobile-react-native-18.20.4.tgz
  echo "abd4b954dc69ddedb57c1e44906e84ffe7cbb21674faf43c85fa60257122bd12  $out/node.tgz" | shasum -a 256 -c
  tar xzf $out/node.tgz -C $out --strip-components 2 package/ios/NodeMobile.xcframework
  rm $out/node.tgz
fi

# The same project as in the Android apps, with the iPhone's own start.
if [ ! -d $out/nodejs-project ]; then
  (cd servers/anivault-scraper && npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev --no-audit --no-fund)
  node android/sync-assets.mjs
  assets=android/app/build/generated/komaAssets
  cp $assets/splash.html $out/
  cp -R $assets/nodejs-project $out/
  cp ios/node/*.js $out/nodejs-project/
  # npm's shortcuts to command line tools: iOS refuses to install an app that has them.
  find $out/nodejs-project -name .bin -prune -exec rm -r {} +
  # The public sign-in addresses and the dub index are not in the repository; the released app has them.
  gh release download --repo Braedennn/Koma-Stream --pattern '*-phone.apk' --output $out/phone.apk --clobber
  unzip -qo $out/phone.apk 'assets/nodejs-project/koma/auth.json' 'assets/nodejs-project/koma/server/data/*' -d $out/apk
  cp -R $out/apk/assets/nodejs-project/koma/. $out/nodejs-project/koma/
  rm -r $out/apk $out/phone.apk
fi

xcodegen --spec ios/project.yml --quiet
build() {
  xcodebuild -quiet -project ios/Koma.xcodeproj -scheme Koma -configuration Release -derivedDataPath $out/xcode \
    CODE_SIGNING_ALLOWED=NO MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$version" "$@" build
}
if [ "${1:-}" = simulator ]; then
  build -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' ARCHS="$(uname -m)"
else
  build -sdk iphoneos -destination 'generic/platform=iOS'
  rm -rf $out/Payload && mkdir $out/Payload
  cp -R $out/xcode/Build/Products/Release-iphoneos/Koma.app $out/Payload/
  (cd $out && rm -f "Koma-$version.ipa" && zip -qry "Koma-$version.ipa" Payload)
  ls -lh $out/*.ipa
fi
