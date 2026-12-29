#!/bin/bash
# Starts Koma in an iPhone simulator, asks its server for a stream and takes pictures.
set -euo pipefail
cd "$(dirname "$0")/build"
mkdir -p pictures
phone=$(xcrun simctl list devices available -j | node -p "Object.values(JSON.parse(require('fs').readFileSync(0)).devices).flat().filter(d => /^iPhone/.test(d.name)).pop().udid")
xcrun simctl bootstatus "$phone" -b
xcrun simctl install "$phone" xcode/Build/Products/Release-iphonesimulator/Koma.app
xcrun simctl launch --stdout="$PWD/pictures/node.log" --stderr="$PWD/pictures/node.log" "$phone" app.koma.stream
trap 'xcrun simctl io "$phone" screenshot pictures/last.png; tail -40 pictures/node.log' EXIT
# The simulator shares the Mac's network, so the app's server answers here too.
curl -fsS --retry 60 --retry-delay 1 --retry-all-errors http://127.0.0.1:4180/api/koma; echo
for at in 5 15 25; do
  sleep $((at - ${last:-0})); last=$at
  xcrun simctl io "$phone" screenshot pictures/first-$at.png
  echo "first start, $at s: $(grep -c 'GET /js/' pictures/node.log || true) scripts loaded"
done
# Once more as a new app, on a phone that is done starting up.
xcrun simctl terminate "$phone" app.koma.stream
xcrun simctl uninstall "$phone" app.koma.stream
xcrun simctl install "$phone" xcode/Build/Products/Release-iphonesimulator/Koma.app
xcrun simctl launch --stdout="$PWD/pictures/again.log" --stderr="$PWD/pictures/again.log" "$phone" app.koma.stream
sleep 12
xcrun simctl io "$phone" screenshot pictures/again.png
echo "new install: $(grep -c 'GET /js/' pictures/again.log || true) scripts loaded"
grep -q 'GET /js/' pictures/node.log && grep -q 'GET /js/' pictures/again.log
curl -sS -m 60 -w '\n%{http_code}\n' 'http://127.0.0.1:4180/api/stream/watch?anilistId=154587&ep=3&type=sub&source=anikoto&fallback=animeheaven' | tail -c 600
xcrun simctl terminate "$phone" app.koma.stream
xcrun simctl launch --stdout="$PWD/pictures/node2.log" --stderr="$PWD/pictures/node2.log" "$phone" app.koma.stream -path '/watch/154587?ep=3&t=300'
sleep 40
xcrun simctl io "$phone" screenshot pictures/watch.png
xcrun simctl terminate "$phone" app.koma.stream
cd ../..
tried=0
xcodebuild test -project ios/Koma.xcodeproj -scheme Koma -configuration Release -derivedDataPath ios/build/xcode -destination "id=$phone" \
  -resultBundlePath ios/build/swipe.xcresult CODE_SIGNING_ALLOWED=NO ARCHS="$(uname -m)" 2>&1 | grep -E "error:|Test Case|TEST|swipe:" || tried=1
xcrun xcresulttool export attachments --path ios/build/swipe.xcresult --output-path ios/build/pictures/swipe || true
cd ios/build
exit $tried
