#!/bin/bash
# fetch-published-linux-packages.sh <chip: x64|arm64> <out dir> - downloads the
# newest alpha's Ubuntu and Fedora packages and renders the Arch recipe from
# the Ubuntu one, so the daily image fill (.github/workflows/check-images.yml)
# downloads the dependencies the packages carry today, as a release's check
# would. A run that builds its own packages fills from those instead
# (.github/actions/linux-check-image).
#
# It downloads nothing, and leaves <out dir> unmade, while the files that name
# a package's dependencies differ between that alpha's commit and this
# checkout. An image is kept under this checkout's files, so one filled from
# the older packages lacks what a newer one asks for, and the check, which
# downloads nothing, fails on it: alpha run 254's Ubuntu checks met an image
# without the TPM libraries their package had begun to recommend.
#
# The release source is the one the updater reads (packaging/release-source.json);
# a package's name is the one scripts/linux-recipes.ts and the updater use.
set -euo pipefail

chip="${1:?usage: fetch-published-linux-packages.sh <x64|arm64> <out dir>}"
out="${2:?}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
base="$(jq -r .downloadBase "$root/packaging/release-source.json")"
case "$chip" in
  x64) deb=amd64.deb rpm=x86_64.rpm ;;
  arm64) deb=arm64.deb rpm=aarch64.rpm ;;
  *) echo "unknown chip $chip" >&2; exit 1 ;;
esac

get() { curl --fail --silent --show-error --location --retry 5 --retry-all-errors --max-time 600 -A infinitary-image-fill "$@"; }

version="$(get "${base}feeds/infinitary-builds.json" | jq -r .channels.alpha.version)"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-alpha\.[0-9]+)?$ ]] || { echo "the release source names no alpha version: '$version'" >&2; exit 1; }
git -C "$root" fetch --quiet --no-tags --depth=1 --filter=blob:none origin "refs/tags/v$version"
changed="$(git -C "$root" diff --name-only --no-renames FETCH_HEAD HEAD -- \
  electron-builder.yml electron-builder.linux.yml packaging/linux scripts/linux-recipes.ts)"
if [[ -n "$changed" ]]; then
  echo "::notice title=No image filled::$version was built before these files changed, so the next run of linux-packages.yml on main fills the image from the packages it builds: ${changed//$'\n'/, }"
  exit 0
fi
mkdir -p "$out"
for ending in "$deb" "$rpm"; do
  get -o "$out/infinitary-$version-linux-$ending" "${base}releases/v$version/infinitary-$version-linux-$ending"
done
node "$root/scripts/linux-recipes.ts" render --version "$version" --deb "$out/infinitary-$version-linux-$deb" --out "$out"
echo "fetch-published-linux-packages: $version for $chip"
