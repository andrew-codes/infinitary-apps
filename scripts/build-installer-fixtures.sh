#!/bin/bash
# Real release binaries at ordered fixture versions, never tags or published releases.
# electron-builder packages the app once, at the first version; its signing hook
# (scripts/installer-copies.ts) makes the other versions from that app, signs
# all five and runs this script's --finish for each as soon as it is signed. The
# step waits for every version and fails, naming them, when any one failed
# (docs/alpha.md, "Isolated signed verification").
set -euo pipefail
node scripts/installer-environment.ts
: "${INSTALLER_FIXTURES:?}" "${CSC_KEYCHAIN:?}" "${APPLE_API_KEY:?}" "${APPLE_API_KEY_ID:?}" "${APPLE_API_ISSUER:?}" "${SIGN_IDENTITY:?}"
: "${INSTALLER_EVIDENCE:?}"

# Everything one version needs once its app is signed: the signed check, Apple's
# answer and ticket, the Gatekeeper check, the kept zip and, for a version
# installed from a disk image, that image signed and notarized.
finish() {
  local VERSION="$1" OUTPUT="$2" INSTALLED_FROM="$3"
  local APP="$OUTPUT/mac-universal/Infinitary.app"
  local SUBMIT="$OUTPUT/notarize.zip"
  scripts/verify-app.sh "$APP" --signed
  ditto -c -k --sequesterRsrc --keepParent "$APP" "$SUBMIT"
  node scripts/installer-notarize.ts "$SUBMIT" "$APP" "$INSTALLER_EVIDENCE/notarization/$VERSION-app.json"
  rm "$SUBMIT"
  scripts/verify-app.sh "$APP" --signed --gatekeeper
  local ZIP="$INSTALLER_FIXTURES/Infinitary-$VERSION-universal.zip"
  ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"
  if [[ "$INSTALLED_FROM" == image ]]; then
    # Its own folder, so two disk images built at once never share one.
    scripts/build-mac-dmg.sh "$APP" "$VERSION" "$OUTPUT/dmg"
    local DMG="$INSTALLER_FIXTURES/Infinitary-$VERSION-mac-universal.dmg"
    mv "$OUTPUT/dmg/Infinitary-$VERSION-mac-universal.dmg" "$DMG"
    codesign --force --sign "$SIGN_IDENTITY" --keychain "$CSC_KEYCHAIN" --timestamp "$DMG"
    node scripts/installer-notarize.ts "$DMG" "$DMG" "$INSTALLER_EVIDENCE/notarization/$VERSION-dmg.json"
    scripts/verify-mac-dmg.sh "$DMG" "$ZIP" "$VERSION"
  fi
}
if [[ "${1:-}" == --finish ]]; then
  finish "$2" "$3" "$4"
  exit
fi

mkdir -p "$INSTALLER_FIXTURES" "$INSTALLER_EVIDENCE/notarization"
cp tests/fixtures/installed-updates/versions.json "$INSTALLER_FIXTURES/versions.json"
FIRST_ALPHA="$(node -p 'require("./tests/fixtures/installed-updates/versions.json").alphaBefore')"
PACKAGES="$RUNNER_TEMP/installer-packages"
rm -rf "$PACKAGES"
pnpm exec electron-builder --mac dir --universal --publish never -c.mac.notarize=false \
  -c.mac.sign=./scripts/installer-copies.ts \
  -c.extraMetadata.version="$FIRST_ALPHA" -c.mac.bundleShortVersion="${FIRST_ALPHA%%-*}" \
  -c.mac.bundleVersion="${FIRST_ALPHA%%-*}" -c.directories.output="$PACKAGES/$FIRST_ALPHA"
rm -rf "$PACKAGES"
# A byte-tampered signed bundle, with an honest ZIP digest, is made on each
# checking Mac from the alphaAfter copy (scripts/installer-tampered-copy.ts),
# so it is never uploaded.
node --input-type=module <<'JS'
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root = process.env.INSTALLER_FIXTURES;
const files = {};
for (const name of readdirSync(root).filter(name => /\.(zip|dmg)$/.test(name))) {
  const sha256 = createHash('sha256'); const sha512 = createHash('sha512');
  for await (const chunk of createReadStream(join(root, name))) { sha256.update(chunk); sha512.update(chunk); }
  files[name] = { sha256: sha256.digest('hex'), sha512: sha512.digest('base64'), size: statSync(join(root, name)).size };
}
writeFileSync(join(root, 'digests.json'), JSON.stringify(files, null, 2));
JS
